import FlowCore
import XCTest

final class MetropolitanTests: XCTestCase {
    func testArterialExtractPreservesGeometryAndCrossCityRouting() throws {
        let network = RoadNetwork.metropolitan
        XCTAssertTrue(network.isMetro)
        XCTAssertGreaterThan(network.roads.count, 30_000)
        XCTAssertFalse(network.snapshot.isEmpty)
        let winding = try XCTUnwrap(network.roads.first { $0.geometry.count > 5 })
        XCTAssertEqual(winding.sourceWay.map { $0 > 0 }, true)
        XCTAssertEqual(winding.geometry.first, network.nodes[winding.from].point)
        XCTAssertEqual(winding.geometry.last, network.nodes[winding.to].point)
        let progress = winding.length * 0.35
        XCTAssertEqual(winding.geometry(startingAt: progress).first, winding.position(progress))
        let city = City(network: network, warm: false)
        let path = try XCTUnwrap(city.route(from: 25, to: 34))
        XCTAssertGreaterThan(path.count, 12)
        XCTAssertEqual(network.roads[path[0]].from, 25)
        XCTAssertEqual(network.roads[path[path.count - 1]].to, 34)
        XCTAssertEqual(city.reachablePairs(), network.possiblePairs)
    }

    func testCitywideFloodReportsAndRemoteRoadClosure() throws {
        let network = RoadNetwork.metropolitan
        var city = City(network: network, warm: false)
        let remote = try XCTUnwrap(network.roads.first { network.district(for: $0.id)?.id == 12 })
        city.toggleClosure(remote.id)
        XCTAssertTrue(city.edges[remote.id].closed)
        XCTAssertTrue(Intelligence.observe(city).contains { $0.topic == .flood && $0.districtID == 12 })
        city.setRain(0.95)
        city.advance(seconds: 112)
        let reports = Intelligence.observe(city).filter { $0.topic == .flood }
        XCTAssertGreaterThan(Set(reports.compactMap(\.districtID)).count, 9)
        XCTAssertGreaterThan(city.edges.filter(\.closed).count, 10)
    }

    func testDifferentSchoolSitesAndFairMetroTrials() throws {
        let network = RoadNetwork.metropolitan
        var city = City(network: network, warm: false)
        let school = try XCTUnwrap(network.pickupSites.last)
        city.triggerSchool(site: school)
        XCTAssertEqual(city.pickupSite, school)
        XCTAssertTrue(Intelligence.observe(city).contains { $0.topic == .schools && $0.location == network.nodes[school].name })
        let comparison = Intelligence.evaluate(city, horizon: 40)
        XCTAssertEqual(comparison.candidates.count, 6)
        XCTAssertEqual(Set(comparison.candidates.map(\.departures)), [comparison.baseline.departures])
    }
}
