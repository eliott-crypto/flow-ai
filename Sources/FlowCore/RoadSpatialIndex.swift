import Foundation

struct RoadSpatialIndex: Sendable {
    private static let step = 0.015
    private let tiles: [Int: [Int]]

    init(roads: [Road]) {
        var tiles: [Int: [Int]] = [:]
        for road in roads {
            let latitudes = road.geometry.map(\.lat)
            let longitudes = road.geometry.map(\.lon)
            let rows = Self.indices(latitudes.min()!...latitudes.max()!)
            let columns = Self.indices(longitudes.min()!...longitudes.max()!)
            for row in rows {
                for column in columns { tiles[row * 100_000 + column, default: []].append(road.id) }
            }
        }
        self.tiles = tiles
    }

    func roads(in latitudes: ClosedRange<Double>, _ longitudes: ClosedRange<Double>) -> [Int] {
        var matches: Set<Int> = []
        for row in Self.indices(latitudes) {
            for column in Self.indices(longitudes) {
                if let ids = tiles[row * 100_000 + column] { matches.formUnion(ids) }
            }
        }
        return matches.sorted()
    }

    private static func indices(_ values: ClosedRange<Double>) -> ClosedRange<Int> {
        Int(floor(values.lowerBound / step))...Int(floor(values.upperBound / step))
    }
}

extension RoadNetwork {
    public func roadIDs(near center: Geo, latitudeSpan: Double, longitudeSpan: Double) -> [Int] {
        guard let spatialIndex else { return Array(roads.indices) }
        let dy = min(0.95, abs(latitudeSpan) / 2)
        let dx = min(0.95, abs(longitudeSpan) / 2)
        return spatialIndex.roads(in: (center.lat - dy)...(center.lat + dy), (center.lon - dx)...(center.lon + dx))
    }
}
