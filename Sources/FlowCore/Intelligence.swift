import Foundation

public enum Topic: String, CaseIterable, Codable, Sendable {
    case traffic = "Traffic", emergency = "Emergency", safety = "Safety", flood = "Flood", schools = "Schools"
}

public enum Severity: String, Codable, Sendable {
    case critical = "Critical", elevated = "Elevated", advisory = "Advisory", resolved = "Resolved"
    var rank: Int { switch self { case .critical: 3; case .elevated: 2; case .advisory: 1; case .resolved: 0 } }
}

public struct CityEvent: Identifiable, Sendable {
    public let topic: Topic
    public let districtID: Int?
    public var id: String { "\(topic.rawValue)-\(districtID ?? -1)" }
    public let title: String
    public let severity: Severity
    public let location: String
    public let point: Geo
    public let evidence: String
    public let impact: String
    public let action: String
    public let quality: String
    public let time: Int
}

public struct EventMonitor: Sendable {
    private var onset: [String: Int] = [:]

    public init() {}

    public mutating func scan(_ city: City) -> [CityEvent] {
        let candidates = Intelligence.observe(city)
        let detected = Set(candidates.map(\.id))
        onset = onset.filter { detected.contains($0.key) }
        return candidates.map { event in
            if onset[event.id] == nil { onset[event.id] = event.time }
            return CityEvent(topic: event.topic, districtID: event.districtID, title: event.title, severity: event.severity, location: event.location,
                             point: event.point, evidence: event.evidence, impact: event.impact, action: event.action,
                             quality: event.quality, time: onset[event.id] ?? event.time)
        }
    }
}

public struct TrialOutcome: Codable, Identifiable, Sendable {
    public let name: String
    public let strategy: Strategy
    public let score: Double
    public let eligible: Bool
    public let reason: String?
    public let completed: Int
    public let departures: Int
    public let completionRate: Double
    public let active: Int
    public let delaySeconds: Double
    public let queue: Double
    public let spillback: Double
    public let risk: Double
    public let accessibleRoutes: Int
    public let accessibleRoads: Int
    public let emergencySeconds: Double?
    public let emergencyRemaining: Double?
    public let emergencyAccess: Bool
    public let priorityIntersections: Int
    public let pickupExposure: Double
    public let pickupArrivalsByMinute: [Int]
    public var id: String { name }
    public var meanDelay: Double { delaySeconds / Double(max(1, departures)) }
    public var hoursLost: Double { delaySeconds / 3600 }
}

public struct Comparison: Codable, Sendable {
    public let seed: UInt64
    public let started: Int
    public let horizon: Int
    public let parameters: Parameters
    public let baseline: TrialOutcome
    public let best: TrialOutcome
    public let candidates: [TrialOutcome]
    public let explanation: String
}

public enum Intelligence {
    public static func observe(_ city: City) -> [CityEvent] {
        let graph = city.network
        let m = city.metrics
        var events: [CityEvent] = []
        let groupCount = graph.isMetro ? RoadNetwork.districts.count : 1
        var traffic = Array<Road?>(repeating: nil, count: groupCount)
        var trafficScores = Array(repeating: 0.0, count: groupCount)
        var safety = traffic
        var safetyScores = trafficScores
        var wetLinks = Array(repeating: 0, count: groupCount)
        var closedLinks = wetLinks
        for road in graph.roads {
            let group = graph.isMetro ? graph.roadDistricts[road.id] : 0
            let state = city.edges[road.id]
            if state.flood > 0.10 { wetLinks[group] += 1 }
            if state.closed {
                closedLinks[group] += 1
                continue
            }
            let score = Double(state.queue) + state.saturation * 11 + (state.obstructed ? 8 : 0)
            if score >= 4 && score > trafficScores[group] {
                traffic[group] = road
                trafficScores[group] = score
            }
            if state.risk.score >= 16 && state.risk.score > safetyScores[group] {
                safety[group] = road
                safetyScores[group] = state.risk.score
            }
        }
        for (group, road) in traffic.enumerated() {
            guard let road else { continue }
            let district = graph.isMetro ? RoadNetwork.districts[group] : nil
            let state = city.edges[road.id]
            let blocked = graph.outgoing[road.to].filter { city.edges[$0].closed || city.edges[$0].saturation >= 0.85 }.count
            let crossing = graph.incoming[road.to].filter { graph.roads[$0].phase != road.phase }
                .reduce(0) { $0 + city.edges[$1].queue }
            let signal = graph.nodes[road.to].signal ? city.signals[road.to].phase : road.phase
            let causes = [state.obstructed ? "lane obstruction" : nil, state.busDwell > 0 ? "bus dwell" : nil,
                          blocked > 0 ? "\(blocked) pressured downstream links" : nil,
                          signal != road.phase ? "approach held by signal" : nil,
                          abs(crossing - state.queue) >= 4 ? "uneven approach demand" : nil].compactMap { $0 }
            let impact = causes.isEmpty ? "\(m.spillbacks) spillback links across the network." : causes.joined(separator: " · ")
            events.append(CityEvent(topic: .traffic, districtID: district?.id, title: state.obstructed ? "Lane capacity reduced" : "Traffic pressure",
                severity: state.queue >= 11 || state.obstructed ? .elevated : .advisory,
                location: district.map { "\($0.name) · \(road.name)" } ?? road.name,
                point: road.position(road.length * 0.86),
                evidence: "\(state.queue) queued · \(Int(state.saturation * 100))% occupied · \(Int(state.speed * 3.6)) km/h model speed.",
                impact: impact, action: state.obstructed ? "Clear obstruction" : "Reallocate green time",
                quality: "Simulated vehicle positions and phases", time: city.time))
        }
        if let mission = city.dispatch {
            let coupling = [m.accessibleRoads < graph.roads.count ? "closures" : nil,
                            city.schoolStart != nil ? "pickup demand" : nil,
                            city.parameters.visibility < 0.9 ? "reduced visibility" : nil].compactMap { $0 }
            events.append(CityEvent(topic: .emergency, districtID: nil, title: mission.arrived == nil ? "Ambulance dispatched" : "Ambulance arrived",
                severity: mission.arrived == nil ? .critical : .resolved, location: graph.nodes[mission.destination].name,
                point: graph.nodes[mission.origin].point,
                evidence: "\(m.emergencyState) · \(mission.reroutes) reroutes · \(m.priorityIntersections) priority junctions.",
                impact: coupling.isEmpty ? "Current queues and signal delays shape the route." : "Route responds to " + coupling.joined(separator: ", ") + ".",
                action: "Request green corridor", quality: "Dynamic routing and simulated dispatch", time: mission.time))
        }
        for (group, road) in safety.enumerated() {
            guard let road else { continue }
            let district = graph.isMetro ? RoadNetwork.districts[group] : nil
            let s = city.edges[road.id]
            let f = s.risk
            let factors = f.contributions.map { "\($0.0.lowercased()) \(Int($0.1))" }.joined(separator: ", ")
            events.append(CityEvent(topic: .safety, districtID: district?.id, title: "Motorcycle conflict exposure",
                severity: f.score >= 34 ? .elevated : .advisory, location: district.map { "\($0.name) · \(road.name)" } ?? graph.nodes[road.to].name,
                point: road.position(road.length * 0.82),
                evidence: "\(Int(f.score))/100 indicator · \(s.motorcycles) motorcycles · \(s.braking) hard-braking samples.",
                impact: "Weighted contributions · \(factors).", action: "Calm conflict approaches",
                quality: "Model-based indicator", time: city.time))
        }
        for group in 0..<groupCount where wetLinks[group] > 0 || closedLinks[group] > 0 {
            let district = graph.isMetro ? RoadNetwork.districts[group] : nil
            let shut = closedLinks[group]
            let wet = wetLinks[group]
            let manual = city.manualClosures.sorted().first { !graph.isMetro || graph.roadDistricts[$0] == group }
            let point = manual.map { graph.roads[$0].position(graph.roads[$0].length / 2) } ?? district?.point ?? RoadNetwork.floodCenter
            let location = district?.name ?? "Phetchaburi corridor"
            events.append(CityEvent(topic: .flood, districtID: district?.id, title: wet > 0 ? "Rainfall disrupting roads" : "Manual road closure",
                severity: shut > 0 ? .critical : .elevated, location: location, point: point,
                evidence: "\(wet) wet directed links · \(shut) closed · scenario peak \(Int(city.floodDepth * 100)) cm.",
                impact: shut > 0 ? "Routing removes closed links. Select this issue to see a route through the area."
                    : "Wet roads slow traffic and reduce space for incoming vehicles.",
                action: "Distribute detour traffic", quality: "Synthetic rainfall and road exposure assumptions", time: city.rainStart ?? city.time))
        }
        if let start = city.schoolStart {
            let waiting = city.pickups.count - city.schoolReleased
            let peak = city.schoolDemand(staggered: city.strategy.stagger).max() ?? 0
            events.append(CityEvent(topic: .schools, districtID: nil, title: "Pickup demand surge", severity: waiting > 0 || m.schoolQueued > 3 ? .elevated : .resolved,
                location: graph.nodes[city.pickupSite].name, point: graph.nodes[city.pickupSite].point,
                evidence: "\(city.pickups.count) synthetic pickups · \(waiting) yet to depart · \(peak)/min departure peak.",
                impact: "\(m.schoolQueued) queued on pickup approaches or awaiting network entry · \(m.schoolArrivals) arrivals served.",
                action: "Stagger and distribute pickup", quality: "Synthetic participants and simulated curb service", time: start))
        }
        return events.sorted {
            if $0.severity.rank == $1.severity.rank { return $0.id < $1.id }
            return $0.severity.rank > $1.severity.rank
        }
    }

    public static func evaluate(_ initial: City, horizon: Int = 720) -> Comparison {
        let length = max(City.stepSeconds, horizon / City.stepSeconds * City.stepSeconds)
        let base = initial.strategy
        var flow = base
        flow.adaptive = true
        flow.greenWave = true
        flow.distribute = true
        flow.priority = initial.dispatch?.arrived == nil && initial.dispatch != nil || base.priority
        flow.stagger = initial.schoolStart != nil || base.stagger
        flow.dispersePickup = initial.schoolStart != nil || base.dispersePickup
        flow.calm = true
        flow.clearObstruction = initial.obstruction != nil || base.clearObstruction
        flow.relocateBusStop = true
        var rescue = base
        rescue.priority = flow.priority
        rescue.distribute = true
        var throughput = base
        throughput.adaptive = true
        throughput.greenWave = true
        throughput.clearObstruction = flow.clearObstruction
        throughput.relocateBusStop = true
        var schools = rescue
        schools.stagger = flow.stagger
        schools.dispersePickup = flow.dispersePickup
        schools.adaptive = true
        var safety = rescue
        safety.calm = true
        safety.clearObstruction = flow.clearObstruction
        safety.stagger = flow.stagger
        safety.dispersePickup = flow.dispersePickup
        let plans = [("Baseline", base), ("Green corridor", rescue), ("Signal coordination", throughput),
                     ("Pickup and access", schools), ("Access and safety", safety), ("Coordinated FLOW", flow)]
        let reference = simulate(initial, name: "Baseline", plan: base, horizon: length, reference: nil)
        let alternatives = plans.dropFirst().map {
            simulate(initial, name: $0.0, plan: $0.1, horizon: length, reference: reference)
        }
        let best = ([reference] + alternatives).filter(\.eligible).min(by: { $0.score < $1.score }) ?? reference
        let explanation: String
        if best.name == reference.name {
            explanation = "The current plan had the best eligible score over the shared horizon. Keep the current operating plan."
        } else {
            let delay = best.meanDelay - reference.meanDelay
            let completed = best.completed - reference.completed
            let risk = best.risk - reference.risk
            var details = "Mean delay \(String(format: "%+.1f", delay)) s per assessed trip, \(String(format: "%+d", completed)) completions and \(String(format: "%+.0f", risk)) weighted motorcycle-minutes."
            if let a = reference.emergencySeconds, let b = best.emergencySeconds {
                details += " Ambulance arrival \(String(format: "%+.0f", b - a)) s."
            } else if best.emergencySeconds != nil {
                details += " Only the selected trial completed the dispatch within the horizon."
            }
            explanation = "\(best.name) had the lowest eligible weighted score. " + details
        }
        return Comparison(seed: initial.seed, started: initial.time, horizon: length, parameters: initial.parameters,
                          baseline: reference, best: best, candidates: [reference] + alternatives, explanation: explanation)
    }

    private static func simulate(_ initial: City, name: String, plan: Strategy, horizon: Int, reference: TrialOutcome?) -> TrialOutcome {
        var city = initial
        city.apply(plan)
        var queue = 0.0
        var spill = 0.0
        let steps = horizon / City.stepSeconds
        var arrivals = Array(repeating: 0, count: (horizon + 59) / 60)
        for step in 0..<steps {
            let previousArrivals = city.metrics.schoolArrivals
            city.step()
            arrivals[step * City.stepSeconds / 60] += city.metrics.schoolArrivals - previousArrivals
            queue += Double(city.edges.reduce(0) { $0 + $1.queue }) / Double(city.edges.count)
            spill += Double(city.metrics.spillbacks)
        }
        queue /= Double(steps)
        spill /= Double(steps)
        let m = city.metrics
        let before = initial.metrics
        let completed = m.completed - before.completed
        let delay = m.totalDelaySeconds - before.totalDelaySeconds
        let risk = m.riskExposure - before.riskExposure
        let pickup = m.schoolQueueExposure - before.schoolQueueExposure
        // Include all scheduled participants in both denominators, even when a policy defers entry.
        let backgroundDepartures = m.departed - before.departed - (city.schoolReleased - initial.schoolReleased)
        let cohort = before.active + before.pending + backgroundDepartures + initial.pickups.count - initial.schoolReleased
        let rate = Double(completed) / Double(max(1, cohort))
        let hasMission = initial.dispatch != nil && initial.dispatch?.arrived == nil
        let arrival = hasMission ? m.emergencySeconds : nil
        let access = !hasMission || m.emergencyState == "Arrived" || m.emergencyState == "En route"
        let routes = city.reachablePairs()
        let emergencyPenalty = hasMission ? (arrival ?? Double(horizon + initial.time - (initial.dispatch?.time ?? 0)) + (m.emergencyRemaining ?? 4000) / 8) : 0
        let rejection: String?
        if let reference, reference.emergencyAccess && !access {
            rejection = "Lost ambulance access"
        } else if let reference, let arrivalBefore = reference.emergencySeconds, (arrival ?? .infinity) > arrivalBefore + 12 {
            rejection = "Ambulance arrival regressed by more than 12 seconds"
        } else if let reference, routes < reference.accessibleRoutes {
            rejection = "Reduced reachable origin–destination pairs"
        } else if let reference, rate + 0.10 < reference.completionRate {
            rejection = "Trip completion fell by more than 10 percentage points"
        } else {
            rejection = nil
        }
        let score = emergencyPenalty * 0.8 + delay / Double(max(1, cohort)) * 1.8
            + queue * 13 + spill * 7 + risk / 25 + pickup / 8 + (1 - rate) * 240
            + Double(city.network.possiblePairs - routes) * 2
        return TrialOutcome(name: name, strategy: plan, score: score, eligible: rejection == nil, reason: rejection,
            completed: completed, departures: cohort, completionRate: rate, active: cohort - completed,
            delaySeconds: delay, queue: queue, spillback: spill, risk: risk, accessibleRoutes: routes,
            accessibleRoads: m.accessibleRoads, emergencySeconds: arrival, emergencyRemaining: hasMission ? m.emergencyRemaining : nil,
            emergencyAccess: access, priorityIntersections: hasMission ? m.priorityIntersections - before.priorityIntersections : 0, pickupExposure: pickup,
            pickupArrivalsByMinute: arrivals)
    }
}
