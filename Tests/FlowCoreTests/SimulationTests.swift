import FlowCore
import XCTest

final class SimulationTests: XCTestCase {
    func testFixedSeedReproducesInitialStateAndTrajectories() {
        var first = City()
        var second = City()
        XCTAssertGreaterThanOrEqual(first.vehicles.count, 300)
        XCTAssertEqual(first.vehicles, second.vehicles)
        XCTAssertEqual(first.edges, second.edges)
        XCTAssertEqual(first.signals, second.signals)
        XCTAssertEqual(first.rng.state, second.rng.state)
        XCTAssertNotEqual(first.vehicles, City(seed: 99).vehicles)
        first.advance(seconds: 180)
        second.advance(seconds: 180)
        XCTAssertEqual(first.vehicles, second.vehicles)
        XCTAssertEqual(first.metrics, second.metrics)
    }

    func testClosingLinksChangesRoutingAndReachability() throws {
        var city = City(warm: false)
        let path = try XCTUnwrap(city.route(from: 5, to: 6))
        let direct = try XCTUnwrap(path.first)
        city.toggleClosure(direct)
        XCTAssertFalse(city.travelCost(direct).isFinite)
        let detour = try XCTUnwrap(city.route(from: 5, to: 6))
        XCTAssertFalse(detour.contains(direct))
        XCTAssertGreaterThan(detour.count, path.count)
        for id in city.network.outgoing[5] where !city.manualClosures.contains(id) { city.toggleClosure(id) }
        XCTAssertNil(city.route(from: 5, to: 6))
        XCTAssertLessThan(city.metrics.accessibleRoutes, 380)
    }

    func testDemandIncreasesOccupancyAndQueues() {
        var low = City()
        var high = low
        low.parameters.demand = 0.16
        high.parameters.demand = 2.1
        low.advance(seconds: 560)
        high.advance(seconds: 560)
        XCTAssertGreaterThan(high.metrics.active, low.metrics.active)
        XCTAssertGreaterThan(high.metrics.meanQueue, low.metrics.meanQueue)
        XCTAssertGreaterThan(high.metrics.totalDelaySeconds, low.metrics.totalDelaySeconds)
    }

    func testCapacityAndNoAdmissionIntoClosedRoads() throws {
        var city = City()
        city.parameters.demand = 2.2
        for _ in 0..<180 {
            city.step()
            XCTAssertTrue(city.edges.allSatisfy { $0.occupancy <= $0.admissionLimit })
        }
        let crowded = try XCTUnwrap(city.edges.indices.max { city.edges[$0].occupancy < city.edges[$1].occupancy })
        city.toggleClosure(crowded)
        city.parameters.capacity = 0.5
        for _ in 0..<120 {
            let previous = city.edges[crowded].occupancy
            city.step()
            XCTAssertLessThanOrEqual(city.edges[crowded].occupancy, previous)
            XCTAssertTrue(city.edges.allSatisfy { $0.occupancy <= $0.capacity })
            XCTAssertEqual(city.edges.reduce(0) { $0 + $1.occupancy }, city.vehicles.count)
        }
    }

    func testSignalCycleChangesIntersectionThroughput() {
        var quick = City()
        var slow = quick
        quick.parameters.cycle = 34
        slow.parameters.cycle = 105
        quick.advance(seconds: 500)
        slow.advance(seconds: 500)
        XCTAssertEqual(quick.rng.state, slow.rng.state)
        XCTAssertNotEqual(quick.metrics.completed, slow.metrics.completed)
        XCTAssertNotEqual(quick.metrics.meanQueue, slow.metrics.meanQueue)
    }

    func testPriorityHonoursMinimumGreenAndAllRed() {
        var city = City()
        XCTAssertTrue(city.sendAmbulance(from: 4, to: 17))
        city.apply(Strategy(priority: true))
        for _ in 0..<320 {
            let prior = city.signals
            city.step()
            for (before, after) in zip(prior, city.signals) {
                if before.phase >= 0 && before.phase != after.phase {
                    XCTAssertEqual(after.phase, -1)
                    XCTAssertGreaterThanOrEqual(before.greenAge, 10)
                    XCTAssertEqual(after.clearanceLeft, 4)
                    XCTAssertFalse(after.priority)
                }
                if before.phase == -1 && after.phase >= 0 {
                    XCTAssertEqual(before.clearanceLeft, City.stepSeconds)
                }
            }
        }
        XCTAssertNotNil(city.dispatch?.arrived)
        XCTAssertGreaterThan(city.metrics.priorityIntersections, 0)
        XCTAssertFalse(city.signals.contains(where: \.priority))
    }

    func testAmbulanceReroutesWhenItsNextLinkCloses() throws {
        var city = City(warm: false)
        XCTAssertTrue(city.sendAmbulance(from: 4, to: 17))
        let mission = try XCTUnwrap(city.dispatch)
        XCTAssertGreaterThanOrEqual(mission.baseline.count, 2)
        city.advance(seconds: 4)
        let next = mission.baseline[1]
        city.toggleClosure(next)
        city.advance(seconds: 620)
        let nextMission = try XCTUnwrap(city.dispatch)
        XCTAssertGreaterThan(nextMission.reroutes, 0)
        XCTAssertNotNil(nextMission.arrived)
        XCTAssertEqual(city.edges[next].occupancy, 0)
    }

    func testFloodReducesCapacityAndClosesExposedLinks() {
        var city = City(warm: false)
        let initial = city.edges[16].admissionLimit
        city.setRain(0.94)
        XCTAssertLessThan(city.edges[16].admissionLimit, initial)
        XCTAssertFalse(city.edges[16].closed)
        city.advance(seconds: 130)
        XCTAssertLessThan(city.metrics.accessibleRoads, city.network.roads.count)
        XCTAssertTrue(city.edges[16].closed)
        XCTAssertFalse(city.route(from: 5, to: 6)?.contains(16) ?? true)
        city.setRain(0)
        XCTAssertEqual(city.metrics.accessibleRoads, city.network.roads.count)
        XCTAssertFalse(city.edges[16].closed)
    }

    func testScheduleMovesDeparturesAndPreservesCohort() {
        var baseline = City()
        baseline.triggerSchool()
        var staggered = baseline
        staggered.apply(Strategy(stagger: true, dispersePickup: true))
        let raw = baseline.schoolDemand(staggered: false)
        let planned = staggered.schoolDemand(staggered: true)
        XCTAssertEqual(raw.reduce(0,+), planned.reduce(0,+))
        XCTAssertGreaterThan(raw.max() ?? 0, planned.max() ?? 0)
        baseline.advance(seconds: 160)
        staggered.advance(seconds: 160)
        XCTAssertGreaterThan(baseline.schoolReleased, staggered.schoolReleased)
        XCTAssertEqual(baseline.rng.state, staggered.rng.state)
    }

    func testVisibilityAndMotorcycleDensityAffectRisk() {
        var normal = City()
        var hazard = normal
        hazard.parameters.visibility = 0.35
        hazard.parameters.motorcycles = 0.75
        normal.advance(seconds: 300)
        hazard.advance(seconds: 300)
        XCTAssertGreaterThan(hazard.vehicles.filter { $0.kind == .motorcycle }.count,
                             normal.vehicles.filter { $0.kind == .motorcycle }.count)
        XCTAssertGreaterThan(hazard.metrics.riskExposure, normal.metrics.riskExposure)
        XCTAssertTrue(hazard.edges.allSatisfy { (0...100).contains($0.risk.score) })
    }

    func testMetricsAndResetReflectState() throws {
        let initial = City()
        var city = initial
        city.advance(seconds: 440)
        let metrics = city.metrics
        XCTAssertEqual(metrics.active, city.vehicles.count)
        XCTAssertEqual(metrics.departed, metrics.active + metrics.pending + metrics.completed)
        XCTAssertGreaterThan(metrics.averageTravel, 0)
        XCTAssertGreaterThan(metrics.hoursLost, 0)
        XCTAssertEqual(metrics.totalDelaySeconds / 3600, metrics.hoursLost, accuracy: 0.000001)
        city = City(seed: city.seed)
        XCTAssertEqual(city.vehicles, initial.vehicles)
        XCTAssertEqual(city.metrics, initial.metrics)
    }

    func testOfflineDemoCompletesAndComparesEqualCohorts() throws {
        var city = City()
        var demo = DemoSequence()
        var visited: [DemoAct] = [.afternoon]
        for _ in 0..<600 where !demo.awaitingDecision {
            if demo.step(&city) { visited.append(demo.act) }
        }
        XCTAssertTrue(demo.awaitingDecision)
        XCTAssertEqual(city.time, DemoAct.optimise.startsAt)
        XCTAssertLessThan(city.metrics.accessibleRoads, city.network.roads.count)
        XCTAssertLessThan(city.schoolReleased, city.pickups.count)
        let topics = Set(Intelligence.observe(city).map(\.topic))
        XCTAssertEqual(topics, Set(Topic.allCases))
        let first = Intelligence.evaluate(city)
        let second = Intelligence.evaluate(city)
        XCTAssertEqual(first.candidates.count, 6)
        XCTAssertEqual(first.candidates.map(\.score), second.candidates.map(\.score))
        XCTAssertEqual(Set(first.candidates.map(\.departures)), [first.baseline.departures])
        XCTAssertEqual(first.best.score, first.candidates.filter(\.eligible).map(\.score).min())
        XCTAssertTrue(first.candidates.allSatisfy { $0.pickupArrivalsByMinute.count == first.horizon / 60 })
        XCTAssertEqual(first.best.name, "Coordinated FLOW")
        XCTAssertLessThan(first.best.delaySeconds, first.baseline.delaySeconds)
        XCTAssertLessThan(try XCTUnwrap(first.best.emergencySeconds), try XCTUnwrap(first.baseline.emergencySeconds))
        demo.apply(first, to: &city)
        for _ in 0..<600 where !demo.finished {
            if demo.step(&city) { visited.append(demo.act) }
        }
        XCTAssertEqual(visited, DemoAct.allCases)
        XCTAssertEqual(city.time, DemoAct.results.startsAt)
        XCTAssertNotNil(city.dispatch?.arrived)
        XCTAssertEqual(city.metrics.emergencySeconds, first.best.emergencySeconds)
    }
}

