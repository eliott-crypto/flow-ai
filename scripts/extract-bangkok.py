#!/usr/bin/env python3
"""Build FLOW's ODbL Bangkok arterial graph from the Geofabrik Thailand PBF."""

import argparse
import collections
import datetime
import json
import math
from pathlib import Path

import osmium


ANCHORS = [
    ("Din Daeng", 13.7594, 100.5488), ("Makkasan North", 13.7571, 100.5532),
    ("Rama IX Junction", 13.7575, 100.5655), ("Rama IX East", 13.7550, 100.5735),
    ("Phetchaburi West", 13.7499, 100.5427), ("Makkasan", 13.7500, 100.5538),
    ("Asok–Phetchaburi", 13.7489, 100.5617), ("Ital Thai Junction", 13.7469, 100.5713),
    ("Bumrungrad", 13.7461, 100.5529), ("Asok Montri", 13.7436, 100.5608),
    ("Prasarnmit", 13.74315, 100.56576), ("Prasarnmit Annex · demo", 13.7432, 100.5688),
    ("Phloen Chit", 13.7430, 100.5481), ("Nana", 13.7406, 100.5554),
    ("Asok Junction", 13.7377, 100.5603), ("Phrom Phong", 13.7305, 100.5696),
    ("Lumphini", 13.7264, 100.5448), ("MedPark", 13.72155, 100.55613),
    ("Queen Sirikit", 13.7234, 100.5596), ("Khlong Toei East", 13.7165, 100.5700),
    ("Rattanakosin", 13.7515, 100.4935), ("Dusit", 13.7708, 100.5081),
    ("Bang Phlat", 13.7940, 100.5065), ("Taling Chan", 13.7884, 100.4360),
    ("Thon Buri", 13.7165, 100.4805), ("Bang Khae", 13.7134, 100.4052),
    ("Nong Khaem", 13.7083, 100.3640), ("Bang Bon", 13.6595, 100.4080),
    ("Bang Khun Thian", 13.6480, 100.4518), ("Rat Burana", 13.6690, 100.5070),
    ("Sathon", 13.7149, 100.5290), ("Yannawa", 13.6850, 100.5404),
    ("Bang Na", 13.6678, 100.6045), ("Prawet", 13.7093, 100.6687),
    ("Lat Krabang", 13.7429, 100.7560), ("Nong Chok", 13.8550, 100.8605),
    ("Min Buri", 13.8165, 100.7310), ("Khlong Sam Wa", 13.8670, 100.7045),
    ("Khan Na Yao", 13.8252, 100.6705), ("Bang Kapi", 13.7673, 100.6452),
    ("Suan Luang", 13.7344, 100.6233), ("Wang Thonglang", 13.7919, 100.6082),
    ("Lat Phrao", 13.8182, 100.5915), ("Bueng Kum", 13.8001, 100.6458),
    ("Sai Mai", 13.9200, 100.6635), ("Bang Khen", 13.8720, 100.6370),
    ("Don Mueang", 13.9123, 100.5900), ("Lak Si", 13.8844, 100.5702),
    ("Chatuchak", 13.8037, 100.5539), ("Bang Sue", 13.8173, 100.5263),
    ("Saphan Sung", 13.7767, 100.6850), ("Thawi Watthana", 13.7878, 100.3655),
    ("Siriraj", 13.7566, 100.4855), ("Vajira", 13.7811, 100.5087),
    ("Rajavithi", 13.7654, 100.5368), ("Bangkok Hospital", 13.7485, 100.5838),
    ("King Chulalongkorn Memorial", 13.7316, 100.5373),
    ("Phaya Thai", 13.7793, 100.5444), ("Sai Tai Mai", 13.7806, 100.4223),
    ("Siam", 13.7455, 100.5347), ("Victory Monument", 13.7645, 100.5383),
    ("Debsirin School", 13.7471, 100.5153), ("Debsirin alternate curb · demo", 13.7478, 100.5136),
    ("Bangkok Patana", 13.6642, 100.6223), ("Patana alternate curb · demo", 13.6655, 100.6181),
    ("Bodindecha School", 13.7711, 100.6112), ("Bodindecha alternate curb · demo", 13.7681, 100.6102)
]

INTEREST = [anchor[1:] for anchor in ANCHORS[:20] + ANCHORS[52:]]
BOUNDS = (13.485, 100.315, 13.975, 100.963)
ARTERIALS = {"trunk": (1, 70), "primary": (1, 55), "secondary": (2, 45), "tertiary": (3, 35)}
LOCAL = {"residential", "unclassified", "living_street"}


def bounds_contains(point):
    lat, lon = point
    return BOUNDS[0] <= lat <= BOUNDS[2] and BOUNDS[1] <= lon <= BOUNDS[3]


def distance2(a, b):
    return ((a[0] - b[0]) * 111195) ** 2 + ((a[1] - b[1]) * 108000) ** 2


def number(value, fallback):
    try:
        return float(value)
    except (ValueError, TypeError):
        return fallback


class Extractor(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.ways = []
        self.points = {}
        self.signals = set()

    def node(self, node):
        if node.tags.get("highway") == "traffic_signals" and bounds_contains((node.location.lat, node.location.lon)):
            self.signals.add(node.id)

    def way(self, way):
        tags = way.tags
        highway = tags.get("highway", "")
        base = highway.removesuffix("_link")
        if base not in ARTERIALS and highway not in LOCAL:
            return
        if tags.get("access") in {"private", "no"} or tags.get("motor_vehicle") in {"private", "no"}:
            return
        if tags.get("motorcar") in {"private", "no"} or tags.get("area") == "yes":
            return
        points = []
        for node in way.nodes:
            if node.location.valid():
                points.append((node.ref, (node.location.lat, node.location.lon)))
        if len(points) < 2 or not any(bounds_contains(point) for _, point in points):
            return
        if highway in LOCAL and not any(distance2(point, anchor) < 370 ** 2
                                        for _, point in points for anchor in INTEREST):
            return

        rank, default_speed = ARTERIALS.get(base, (4, 29))
        direction = tags.get("oneway")
        if direction is None and tags.get("junction") == "roundabout":
            direction = "yes"
        lanes = max(1, min(7, int(number(tags.get("lanes"), 2))))
        forward = max(1, min(7, int(number(tags.get("lanes:forward"), lanes if direction == "yes" else lanes // 2))))
        backward = max(1, min(7, int(number(tags.get("lanes:backward"), lanes if direction == "-1" else lanes // 2))))
        name = tags.get("name:en") or tags.get("name") or tags.get("ref")
        name = name or ("Arterial connector" if rank <= 2 else "Local connector")
        speed = max(15, min(100, number(tags.get("maxspeed"), default_speed)))
        bike = tags.get("motorcycle") not in {"no", "private"} and tags.get("motorroad") != "yes"
        bridge = tags.get("bridge") not in {None, "no"}
        sequence = [index for index, _ in points]
        if sequence[0] == sequence[-1] and len(sequence) == 2:
            return
        for index, point in points:
            self.points[index] = point
        self.ways.append((way.id, sequence, name, rank, direction, forward, backward, speed, bike, bridge))


def simplify(points, tolerance=1.3):
    if len(points) < 3:
        return points
    a, b = points[0], points[-1]
    dx = (b[1] - a[1]) * 108000
    dy = (b[0] - a[0]) * 111195
    length = dx * dx + dy * dy
    furthest = 0
    split = 0
    for i, point in enumerate(points[1:-1], 1):
        x = (point[1] - a[1]) * 108000
        y = (point[0] - a[0]) * 111195
        t = min(1, max(0, (x * dx + y * dy) / length)) if length else 0
        error = (x - t * dx) ** 2 + (y - t * dy) ** 2
        if error > furthest:
            furthest = error
            split = i
    if furthest <= tolerance ** 2:
        return [a, b]
    return simplify(points[:split + 1], tolerance)[:-1] + simplify(points[split:], tolerance)


def largest_component(edges):
    links = collections.defaultdict(list)
    reverse = collections.defaultdict(list)
    for source, target, *_ in edges:
        links[source].append(target)
        reverse[target].append(source)
    visited = set()
    finished = []
    for start in sorted(set(links) | set(reverse)):
        if start in visited:
            continue
        visited.add(start)
        stack = [(start, iter(links[start]))]
        while stack:
            node, neighbors = stack[-1]
            neighbor = next(neighbors, None)
            if neighbor is None:
                finished.append(node)
                stack.pop()
            elif neighbor not in visited:
                visited.add(neighbor)
                stack.append((neighbor, iter(links[neighbor])))
    largest = set()
    visited.clear()
    for start in reversed(finished):
        if start in visited:
            continue
        component = {start}
        visited.add(start)
        stack = [start]
        while stack:
            for neighbor in reverse[stack.pop()]:
                if neighbor not in visited:
                    component.add(neighbor)
                    visited.add(neighbor)
                    stack.append(neighbor)
        if len(component) > len(largest):
            largest = component
    return largest


def make_graph(extract):
    membership = collections.Counter()
    endpoint = set()
    for _, sequence, *_ in extract.ways:
        membership.update(set(sequence))
        endpoint.update([sequence[0], sequence[-1]])
    breaks = endpoint | extract.signals | {node for node, count in membership.items() if count > 1}
    points = extract.points
    local_to_anchors = set()
    for _, lat, lon in ANCHORS:
        nearest = min((ref for ref in points if ref not in local_to_anchors),
                      key=lambda ref: distance2(points[ref], (lat, lon)))
        local_to_anchors.add(nearest)
    breaks.update(local_to_anchors)

    edges = []
    for way, sequence, name, rank, direction, forward, backward, speed, bike, bridge in extract.ways:
        start = 0
        for end, node in enumerate(sequence[1:], 1):
            if node not in breaks:
                continue
            a, b = sequence[start], node
            shape = [points[index] for index in sequence[start:end + 1]]
            start = end
            if a == b or not (bounds_contains(points[a]) and bounds_contains(points[b])):
                continue
            geometry = simplify(shape)
            if direction != "-1":
                edges.append((a, b, way, name, rank, forward, speed, bike, bridge, geometry))
            if direction not in {"yes", "true", "1"}:
                edges.append((b, a, way, name, rank, backward, speed, bike, bridge, list(reversed(geometry))))

    valid = largest_component(edges)
    edges = [edge for edge in edges if edge[0] in valid and edge[1] in valid]
    names = {}
    for a, b, _, name, *_ in edges:
        names.setdefault(a, name)
        names.setdefault(b, name)
    numbered = []
    assigned = set()
    for name, lat, lon in ANCHORS:
        node = min((ref for ref in valid if ref not in assigned),
                   key=lambda ref: distance2(points[ref], (lat, lon)))
        numbered.append(node)
        assigned.add(node)
        names[node] = name
        print(f"{name:35} {math.sqrt(distance2(points[node], (lat, lon))):6.1f} m onto network")
    numbered.extend(sorted(valid - assigned))
    ids = {ref: i for i, ref in enumerate(numbered)}
    nodes = [{"name": names[ref], "lat": points[ref][0], "lon": points[ref][1],
              "signal": ref in extract.signals} for ref in numbered]
    roads = [{"a": ids[a], "b": ids[b], "way": way, "name": name, "rank": rank, "lanes": lanes,
              "kph": speed, "motorcycle": bike, "bridge": bridge, "shape": geometry}
             for a, b, way, name, rank, lanes, speed, bike, bridge, geometry in edges]
    return nodes, roads


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--snapshot", help="Timestamp from the Geofabrik extract header")
    args = parser.parse_args()
    extract = Extractor()
    extract.apply_file(str(args.input), locations=True, idx="flex_mem")
    nodes, roads = make_graph(extract)
    snapshot = args.snapshot or osmium.FileProcessor(str(args.input)).header.get("osmosis_replication_timestamp")
    source = {"name": "© OpenStreetMap contributors", "licence": "ODbL 1.0",
              "snapshot": snapshot or datetime.date.today().isoformat(), "bounds": BOUNDS}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps({"source": source, "nodes": nodes, "roads": roads},
                                      ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"{len(nodes):,} nodes, {len(roads):,} directed road segments written to {args.output}")


if __name__ == "__main__":
    main()
