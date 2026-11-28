import Foundation

public struct MetroDistrict: Identifiable, Sendable {
    public let id: Int
    public let name: String
    public let point: Geo
    public let floodRadius: Double
}

extension RoadNetwork {
    public static let skylineCenter = Geo(13.765, 100.630)
    public static let districts = [
        MetroDistrict(id: 0, name: "Asok", point: floodCenter, floodRadius: 1550),
        MetroDistrict(id: 1, name: "Old Bangkok", point: Geo(13.756, 100.500), floodRadius: 1800),
        MetroDistrict(id: 2, name: "West Bangkok", point: Geo(13.766, 100.421), floodRadius: 2600),
        MetroDistrict(id: 3, name: "Bang Khae", point: Geo(13.708, 100.398), floodRadius: 2200),
        MetroDistrict(id: 4, name: "Bang Khun Thian", point: Geo(13.650, 100.444), floodRadius: 2600),
        MetroDistrict(id: 5, name: "Sathon–Yannawa", point: Geo(13.6995, 100.536), floodRadius: 1950),
        MetroDistrict(id: 6, name: "Bang Na", point: Geo(13.670, 100.615), floodRadius: 2700),
        MetroDistrict(id: 7, name: "Lat Krabang", point: Geo(13.729, 100.754), floodRadius: 2750),
        MetroDistrict(id: 8, name: "East Bangkok", point: Geo(13.833, 100.808), floodRadius: 2700),
        MetroDistrict(id: 9, name: "Min Buri", point: Geo(13.813, 100.729), floodRadius: 2000),
        MetroDistrict(id: 10, name: "Bang Kapi", point: Geo(13.772, 100.642), floodRadius: 2200),
        MetroDistrict(id: 11, name: "Lat Phrao", point: Geo(13.818, 100.601), floodRadius: 2000),
        MetroDistrict(id: 12, name: "Don Mueang", point: Geo(13.913, 100.589), floodRadius: 2500),
        MetroDistrict(id: 13, name: "Bang Khen", point: Geo(13.876, 100.652), floodRadius: 2300),
        MetroDistrict(id: 14, name: "Chatuchak", point: Geo(13.812, 100.552), floodRadius: 2000)
    ]

    public static let metropolitan: RoadNetwork = {
        let resource = Bundle.main.url(forResource: "FLOW_FlowCore", withExtension: "bundle")
            .flatMap(Bundle.init(url:)) ?? .module
        guard let url = resource.url(forResource: "bangkok-arterials", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let extract = try? JSONDecoder().decode(ArterialExtract.self, from: data),
              extract.nodes.count > 100, !extract.roads.isEmpty else { return .bangkok }

        let nodes = extract.nodes.enumerated().map { index, node in
            Junction(id: index, name: node.name, point: Geo(node.lat, node.lon), signal: node.signal)
        }
        var outgoing = Array(repeating: [Int](), count: nodes.count)
        var incoming = outgoing
        var roads: [Road] = []
        var group: [Int] = []
        for edge in extract.roads {
            guard nodes.indices.contains(edge.a), nodes.indices.contains(edge.b), edge.shape.count > 1,
                  edge.shape.allSatisfy({ $0.count == 2 }) else { continue }
            let geometry = edge.shape.map { Geo($0[0], $0[1]) }
            let length = zip(geometry, geometry.dropFirst()).reduce(0) { $0 + $1.0.distance(to: $1.1) }
            guard length > 0.5 else { continue }
            let from = geometry[geometry.count - 2]
            let to = geometry[geometry.count - 1]
            let approachPhase = abs(from.lon - to.lon) > abs(from.lat - to.lat) ? 0 : 1
            let midpoint = geometry[geometry.count / 2].toward(geometry[0], fraction: geometry.count == 2 ? 0.5 : 0.15)
            let district = districts.min(by: { $0.point.distance(to: midpoint) < $1.point.distance(to: midpoint) })!
            let exposure = max(0, 1.17 - district.point.distance(to: midpoint) / district.floodRadius)
            let id = roads.count
            var classes: Set<VehicleKind> = [.car, .bus, .ambulance]
            if edge.motorcycle { classes.insert(.motorcycle) }
            roads.append(Road(id: id, from: edge.a, to: edge.b, name: edge.name, geometry: geometry, length: length,
                lanes: edge.lanes, speed: edge.kph / 3.6, phase: approachPhase, floodExposure: min(1, exposure) * (edge.bridge ? 0.22 : 1),
                hasBusStop: edge.rank <= 2 && length > 135 && id.isMultiple(of: 5), classes: classes,
                level: edge.rank, sourceWay: edge.way))
            outgoing[edge.a].append(id)
            incoming[edge.b].append(id)
            group.append(district.id)
        }
        let origins = Array(0..<52) + [57, 58, 59, 60]
        let links = nodes.map { node -> [Int] in
            let distances = origins.filter { $0 != node.id }.map { ($0, node.point.distance(to: nodes[$0].point)) }
            let local = distances.filter { (550...8_000).contains($0.1) }.sorted { $0.1 < $1.1 }.map(\.0)
            return local.isEmpty ? Array(distances.sorted { $0.1 < $1.1 }.prefix(4).map(\.0)) : local
        }
        let closure = roads.filter { group[$0.id] == 0 && $0.level <= 2 && $0.length > 45 }.max(by: {
            $0.floodExposure < $1.floodExposure
        })?.id ?? 0
        let obstruction = roads.filter { $0.to == 14 || $0.from == 14 }.max { $0.length < $1.length }?.id ?? closure
        return RoadNetwork(nodes: nodes, roads: roads, outgoing: outgoing, incoming: incoming, isMetro: true,
                           snapshot: extract.source.snapshot, roadDistricts: group, spatialIndex: RoadSpatialIndex(roads: roads), backgroundDestinations: links,
                           demandOrigins: origins, connectivityAnchors: Array(20..<52) + [0, 4, 6, 10, 14, 17],
                           defaultClosure: closure, defaultObstruction: obstruction)
    }()
}

private struct ArterialExtract: Decodable {
    let source: Source
    let nodes: [Node]
    let roads: [Edge]

    struct Source: Decodable { let snapshot: String }
    struct Node: Decodable {
        let name: String
        let lat: Double
        let lon: Double
        let signal: Bool
    }
    struct Edge: Decodable {
        let a: Int
        let b: Int
        let way: Int
        let name: String
        let rank: Int
        let lanes: Int
        let kph: Double
        let motorcycle: Bool
        let bridge: Bool
        let shape: [[Double]]
    }
}
