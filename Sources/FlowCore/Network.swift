import Foundation

public struct Geo: Codable, Equatable, Sendable {
    public let lat: Double
    public let lon: Double

    public init(_ lat: Double, _ lon: Double) {
        self.lat = lat
        self.lon = lon
    }

    public func distance(to other: Geo) -> Double {
        let dy = (other.lat - lat) * 111_195
        let dx = (other.lon - lon) * 111_195 * cos((lat + other.lat) * .pi / 360)
        return hypot(dx, dy)
    }

    public func toward(_ other: Geo, fraction: Double) -> Geo {
        Geo(lat + (other.lat - lat) * fraction, lon + (other.lon - lon) * fraction)
    }
}

public struct Junction: Identifiable, Sendable {
    public let id: Int
    public let name: String
    public let point: Geo
    public let signal: Bool
}

public struct Road: Identifiable, Sendable {
    public let id: Int
    public let from: Int
    public let to: Int
    public let name: String
    public let geometry: [Geo]
    public let length: Double
    public let lanes: Int
    public let speed: Double
    public let phase: Int
    public let floodExposure: Double
    public let hasBusStop: Bool
    public let classes: Set<VehicleKind>
    public var level: Int = 1
    public var sourceWay: Int? = nil

    public func geometry(startingAt progress: Double) -> [Geo] {
        guard progress > 0 else { return geometry }
        var remaining = progress
        for index in 0..<(geometry.count - 1) {
            let a = geometry[index]
            let b = geometry[index + 1]
            let length = a.distance(to: b)
            if remaining < length {
                return [a.toward(b, fraction: remaining / length)] + geometry[(index + 1)...]
            }
            remaining -= length
        }
        return [geometry.last!]
    }

    public func position(_ progress: Double, leftOffset: Double = 0) -> Geo {
        var remaining = max(0, min(length, progress))
        for (a, b) in zip(geometry, geometry.dropFirst()) {
            let distance = a.distance(to: b)
            if remaining <= distance + 0.01 {
                let p = a.toward(b, fraction: min(1, remaining / max(1, distance)))
                let lateral = leftOffset / max(1, distance)
                return Geo(p.lat + (b.lon - a.lon) * lateral, p.lon - (b.lat - a.lat) * lateral)
            }
            remaining -= distance
        }
        return geometry.last!
    }
}

public struct RoadNetwork: Sendable {
    public let nodes: [Junction]
    public let roads: [Road]
    public let outgoing: [[Int]]
    public let incoming: [[Int]]
    public var isMetro = false
    public var snapshot = ""
    public var roadDistricts: [Int] = []
    var spatialIndex: RoadSpatialIndex? = nil
    public var backgroundDestinations: [[Int]] = []
    public var demandOrigins: [Int] = []
    public var connectivityAnchors: [Int] = []
    public var defaultClosure = 16
    public var defaultObstruction = 36

    public var hospitalStops: [Int] { isMetro ? Self.hospitals + [52, 53, 54, 55, 56] : Self.hospitals }
    public var ambulanceOrigins: [Int] { isMetro ? Self.dispatchPoints + [20, 22, 25, 28, 30, 32, 34, 36, 39, 45, 46, 48] : Self.dispatchPoints }
    public var pickupSites: [Int] { isMetro ? [Self.school, 61, 63, 65] : [Self.school] }
    public var possiblePairs: Int {
        let count = isMetro ? connectivityAnchors.count : nodes.count
        return count * (count - 1)
    }

    public func district(for road: Int) -> MetroDistrict? {
        isMetro && roadDistricts.indices.contains(road) ? Self.districts[roadDistricts[road]] : nil
    }

    public static let bangkokCenter = Geo(13.7563, 100.5018)
    public static let corridorCenter = Geo(13.7427, 100.5584)
    public static let school = 10
    public static let pickupAnnex = 11
    public static let hospitals = [8, 17]
    public static let dispatchPoints = [4, 7, 13, 19]
    public static let floodCenter = Geo(13.7485, 100.5606)

    public static let bangkok: RoadNetwork = {
        // Corridor topology and access points are schematic; see DATA_SOURCES.md.
        let points: [(String, Double, Double)] = [
            ("Din Daeng", 13.7594, 100.5488), ("Makkasan North", 13.7571, 100.5532),
            ("Rama IX Junction", 13.7575, 100.5655), ("Rama IX East", 13.7550, 100.5735),
            ("Phetchaburi West", 13.7499, 100.5427), ("Makkasan", 13.7500, 100.5538),
            ("Asok–Phetchaburi", 13.7489, 100.5617), ("Ital Thai Junction", 13.7469, 100.5713),
            ("Bumrungrad", 13.7461, 100.5529), ("Asok Montri", 13.7436, 100.5608),
            ("Prasarnmit", 13.74315, 100.56576), ("Prasarnmit Annex · demo", 13.7432, 100.5688),
            ("Phloen Chit", 13.7430, 100.5481), ("Nana", 13.7406, 100.5554),
            ("Asok Junction", 13.7377, 100.5603), ("Phrom Phong", 13.7305, 100.5696),
            ("Lumphini", 13.7264, 100.5448), ("MedPark", 13.72155, 100.55613),
            ("Queen Sirikit", 13.7234, 100.5596), ("Khlong Toei East", 13.7165, 100.5700)
        ]
        let nodes = points.enumerated().map { index, item in
            Junction(id: index, name: item.0, point: Geo(item.1, item.2), signal: ![8, 10, 11, 17].contains(index))
        }
        typealias Link = (Int, Int, String, Int, Double, Double)
        let links: [Link] = [
            (0,1,"Din Daeng Road",2,48,0), (1,2,"Rama IX Road",3,52,0), (2,3,"Rama IX Road",3,52,0),
            (0,4,"Ratchaprarop Corridor",2,43,0), (1,5,"Makkasan Connector",2,38,0.32), (2,6,"Asok–Din Daeng Road",2,50,0.82),
            (3,7,"Rama IX Connector",2,43,0), (4,5,"Phetchaburi Road",2,46,0.15),
            (5,6,"Phetchaburi Road",2,43,1), (6,7,"New Phetchaburi Road",2,46,0.56),
            (4,12,"Witthayu Road",2,41,0), (5,8,"Soi Nana Nuea",1,31,0.28), (6,9,"Asok Montri Road",2,41,0.79),
            (7,11,"Soi Sukhumvit 39",1,29,0.12), (8,12,"Phloen Chit Connector",1,26,0),
            (8,13,"Sukhumvit Soi 3",1,32,0), (9,10,"Prasarnmit Access",1,21,0), (10,11,"Prasarnmit Campus Link",1,22,0),
            (9,14,"Asok Montri Road",2,38,0), (10,14,"Sukhumvit Soi 23",1,28,0), (11,15,"Soi Sukhumvit 39",1,30,0),
            (12,13,"Sukhumvit Road",2,40,0), (13,14,"Sukhumvit Road",2,38,0), (14,15,"Sukhumvit Road",2,43,0),
            (12,16,"Witthayu Road",2,42,0), (13,17,"Duang Phithak Link",1,38,0), (14,18,"Ratchadaphisek Road",2,45,0),
            (15,19,"Khlong Toei Connector",2,39,0), (16,17,"Rama IV Road",3,51,0), (17,18,"Rama IV Road",2,46,0),
            (18,19,"Rama IV Road",3,48,0)
        ]
        var roads: [Road] = []
        for (a, b, name, lanes, kph, flood) in links {
            for (from, to) in [(a, b), (b, a)] {
                let p = nodes[from].point
                let q = nodes[to].point
                let eastWest = abs(p.lon - q.lon) > abs(p.lat - q.lat) * 0.88
                let classes: Set<VehicleKind> = name.contains("Campus") ? [.car, .motorcycle, .ambulance] : Set(VehicleKind.allCases)
                roads.append(Road(
                    id: roads.count, from: from, to: to, name: name, geometry: [p, q], length: p.distance(to: q),
                    lanes: lanes, speed: kph / 3.6, phase: eastWest ? 0 : 1, floodExposure: flood,
                    hasBusStop: name == "Sukhumvit Road" || (a == 5 && b == 6), classes: classes
                ))
            }
        }
        return RoadNetwork(
            nodes: nodes, roads: roads,
            outgoing: nodes.map { node in roads.filter { $0.from == node.id }.map(\.id) },
            incoming: nodes.map { node in roads.filter { $0.to == node.id }.map(\.id) }
        )
    }()
}
