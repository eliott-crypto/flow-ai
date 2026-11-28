import Foundation

public enum DemoAct: Int, CaseIterable, Sendable {
    case afternoon, pickup, rain, safety, rescue, optimise, results

    public var title: String {
        switch self {
        case .afternoon: "Bangkok at 15:30"
        case .pickup: "School pickup"
        case .rain: "Flash flood"
        case .safety: "Motorcycle exposure"
        case .rescue: "Ambulance dispatch"
        case .optimise: "Activate FLOW"
        case .results: "Compare outcomes"
        }
    }

    public var startsAt: Int {
        switch self {
        case .afternoon: 0
        case .pickup: 140
        case .rain: 280
        case .safety: 420
        case .rescue: 560
        case .optimise: 620
        case .results: 1080
        }
    }

    public var topic: Topic? {
        switch self {
        case .pickup: .schools
        case .rain: .flood
        case .safety: .safety
        case .rescue: .emergency
        default: nil
        }
    }

    public var narration: String {
        switch self {
        case .afternoon: "Traffic moves across Bangkok. The demo follows a sequence around Asok."
        case .pickup: "Synthetic pickup demand enters the same roads as afternoon traffic."
        case .rain: "Rising water reduces capacity. Closed links are removed from routing."
        case .safety: "Track conflict exposure as motorcycles share diverted approaches."
        case .rescue: "An ambulance estimates a route to MedPark under the current conditions."
        case .optimise: "Test five policies against an identical baseline before applying a plan."
        case .results: "One city. One intelligence layer. A smarter way to move."
        }
    }
}

public struct DemoSequence: Sendable {
    public private(set) var act: DemoAct = .afternoon
    public private(set) var comparison: Comparison?
    public var awaitingDecision: Bool { act == .optimise && comparison == nil }
    public var finished: Bool { act == .results }

    public init() {}

    @discardableResult
    public mutating func step(_ city: inout City) -> Bool {
        guard !awaitingDecision, !finished else { return false }
        city.step()
        guard let next = DemoAct(rawValue: act.rawValue + 1), city.time >= next.startsAt else { return false }
        act = next
        switch next {
        case .pickup:
            city.parameters.schoolSize = 240
            city.parameters.demand = 1.18
            city.triggerSchool(secondWave: true)
        case .rain:
            city.setRain(0.94)
        case .safety:
            city.parameters.visibility = 0.43
            city.setObstruction(city.network.defaultObstruction)
        case .rescue:
            city.sendAmbulance(from: 4, to: RoadNetwork.hospitals[1])
        default: break
        }
        return true
    }

    public mutating func apply(_ result: Comparison, to city: inout City) {
        guard awaitingDecision, city.time == result.started else { return }
        comparison = result
        city.apply(result.best.strategy)
    }
}
