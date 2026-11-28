import Foundation

public enum VehicleKind: String, Codable, CaseIterable, Sendable {
    case car, motorcycle, bus, ambulance
    var speedFactor: Double {
        switch self {
        case .car: 1
        case .motorcycle: 1.08
        case .bus: 0.75
        case .ambulance: 1.13
        }
    }
}

public struct Vehicle: Identifiable, Equatable, Sendable {
    public let id: Int
    public let kind: VehicleKind
    public let origin: Int
    public let destination: Int
    public var route: [Int]
    public var leg = 0
    public var progress = 0.0
    public var speed = 0.0
    public var delay = 0.0
    public let departure: Int
    public let school: Bool
    var lastRouteCheck: Int
    var busDwelled = false

    public var priority: Int { kind == .ambulance ? 1 : 0 }
    public var edge: Int? { route.indices.contains(leg) ? route[leg] : nil }
}

public struct SeededRandom: Sendable {
    public private(set) var state: UInt64
    public init(seed: UInt64) { state = seed }
    public mutating func next() -> Double {
        state &+= 0x9e3779b97f4a7c15
        var z = state
        z = (z ^ (z >> 30)) &* 0xbf58476d1ce4e5b9
        z = (z ^ (z >> 27)) &* 0x94d049bb133111eb
        return Double((z ^ (z >> 31)) >> 11) / 9_007_199_254_740_992
    }
    mutating func index(_ count: Int) -> Int { Int(next() * Double(count)) }
}

public struct Parameters: Codable, Equatable, Sendable {
    public var demand = 1.0
    public var motorcycles = 0.34
    public var capacity = 1.0
    public var cycle = 54.0
    public var rain = 0.0
    public var closureThreshold = 0.66
    public var schoolSize = 160.0
    public var visibility = 1.0
    public init() {}
}

public struct Strategy: Codable, Equatable, Sendable {
    public var adaptive = false
    public var greenWave = false
    public var distribute = false
    public var priority = false
    public var stagger = false
    public var dispersePickup = false
    public var calm = false
    public var clearObstruction = false
    public var relocateBusStop = false

    public init(adaptive: Bool = false, greenWave: Bool = false, distribute: Bool = false, priority: Bool = false,
                stagger: Bool = false, dispersePickup: Bool = false, calm: Bool = false,
                clearObstruction: Bool = false, relocateBusStop: Bool = false) {
        self.adaptive = adaptive
        self.greenWave = greenWave
        self.distribute = distribute
        self.priority = priority
        self.stagger = stagger
        self.dispersePickup = dispersePickup
        self.calm = calm
        self.clearObstruction = clearObstruction
        self.relocateBusStop = relocateBusStop
    }

    public var actions: [String] {
        [(adaptive,"Reallocate green time"), (greenWave,"Coordinate corridor offsets"), (distribute,"Distribute route demand"),
         (priority,"Request ambulance priority"), (stagger,"Stagger pickup windows"), (dispersePickup,"Open annex pickup"),
         (calm,"Calm motorcycle conflict zones"), (clearObstruction,"Remove lane obstruction"),
         (relocateBusStop,"Relocate simulated bus stop")].compactMap { $0.0 ? $0.1 : nil }
    }
}

public struct EdgeState: Equatable, Sendable {
    public var occupancy = 0
    public var capacity = 1
    public var admissionLimit = 1
    public var queue = 0
    public var motorcycles = 0
    public var braking = 0
    public var busDwell = 0
    public var motorcycleMerges = 0
    public var speed = 0.0
    public var flood = 0.0
    public var closed = false
    public var obstructed = false
    public var risk = RiskFactors()
    public var saturation: Double { Double(occupancy) / Double(max(1, capacity)) }
}

public struct RiskFactors: Equatable, Sendable {
    public var motorcycles = 0.0
    public var speedMix = 0.0
    public var conflict = 0.0
    public var braking = 0.0
    public var visibility = 0.0
    public var flood = 0.0
    public var merges = 0.0

    public var contributions: [(String, Double)] {
        [("Density", 23 * motorcycles), ("Speed mix", 17 * speedMix), ("Conflicting queues", 22 * conflict),
         ("Braking", 14 * braking), ("Visibility", 10 * visibility), ("Flood exposure", 8 * flood),
         ("Merging", 6 * merges)]
    }

    public var score: Double {
        min(100, 23 * motorcycles + 17 * speedMix + 22 * conflict + 14 * braking + 10 * visibility + 8 * flood + 6 * merges)
    }
}

public struct Signal: Equatable, Sendable {
    public static let clearance = 4
    public static let minimumGreen = 10
    public private(set) var phase: Int
    public private(set) var greenAge: Int
    public private(set) var clearanceLeft = 0
    public private(set) var nextPhase: Int
    public private(set) var priority = false
    public private(set) var pendingPriority = false

    init(index: Int) {
        phase = index.isMultiple(of: 2) ? 0 : 1
        nextPhase = phase
        greenAge = 8 + (index % 6) * 4
    }

    mutating func advance(normal: Int, request: Int?) {
        if clearanceLeft > 0 {
            clearanceLeft -= City.stepSeconds
            if clearanceLeft == 0 {
                phase = nextPhase
                greenAge = 0
                priority = pendingPriority && request == phase
            }
            return
        }
        let wanted = request ?? normal
        priority = request == phase
        if wanted != phase && greenAge >= Self.minimumGreen {
            phase = -1
            clearanceLeft = Self.clearance
            nextPhase = wanted
            pendingPriority = request != nil
            priority = false
        } else {
            greenAge += City.stepSeconds
        }
    }
}

public struct Pickup: Identifiable, Equatable, Sendable {
    public let id: Int
    public let origin: Int
    public let baseline: Int
    public let staggered: Int
    public let window: Int
}

public struct Metrics: Codable, Equatable, Sendable {
    public var time = 0
    public var active = 0
    public var pending = 0
    public var departed = 0
    public var completed = 0
    public var completedTravelSeconds = 0.0
    public var totalDelaySeconds = 0.0
    public var meanQueue = 0.0
    public var riskExposure = 0.0
    public var accessibleRoads = 0
    public var accessibleRoutes = 0
    public var emergencySeconds: Double?
    public var emergencyRemaining: Double?
    public var emergencyState = "No dispatch"
    public var priorityIntersections = 0
    public var schoolQueued = 0
    public var schoolArrivals = 0
    public var spillbacks = 0
    public var schoolQueueExposure = 0.0
    public var throughput = 0
    public var averageTravel: Double { completed == 0 ? 0 : completedTravelSeconds / Double(completed) }
    public var averageDelay: Double { totalDelaySeconds / Double(max(1, departed)) }
    public var hoursLost: Double { totalDelaySeconds / 3600 }
}

public struct Dispatch: Equatable, Sendable {
    public let id: Int
    public let origin: Int
    public let destination: Int
    public let time: Int
    public let baseline: [Int]
    public let baselineETA: Double?
    public var recommendedETA: Double?
    public var arrived: Int?
    public var priorityNodes: Set<Int> = []
    public var reroutes = 0
}

public struct City: Sendable {
    public static let stepSeconds = 2
    public static let defaultSeed: UInt64 = 240531
    public let network: RoadNetwork
    public let seed: UInt64
    public var parameters = Parameters()
    public var strategy = Strategy()
    public private(set) var time = 0
    public private(set) var vehicles: [Vehicle] = []
    public private(set) var edges: [EdgeState]
    public private(set) var signals: [Signal]
    public private(set) var rng: SeededRandom
    public private(set) var metrics = Metrics()
    public private(set) var dispatch: Dispatch?
    public private(set) var pickups: [Pickup] = []
    public private(set) var schoolStart: Int?
    public private(set) var pickupSite = RoadNetwork.school
    public var pickupAnnex: Int { pickupSite == RoadNetwork.school ? RoadNetwork.pickupAnnex : pickupSite + 1 }
    public private(set) var rainStart: Int?
    public private(set) var manualClosures: Set<Int> = []
    public private(set) var obstruction: Int?
    public private(set) var floodLevel = 0.0
    public private(set) var floodDepth = 0.0
    private var pending: [Vehicle] = []
    private var releasedPickups: Set<Int> = []
    private var nextID = 0
    private var departureCredit = 0.0
    private var recentCompletions: [Int] = []
    private var schoolNextService = [0, 0]
    private var queueIntegral = 0.0
    private var riskIntegral = 0.0
    private var observedTime = 0.0

    public init(seed: UInt64 = defaultSeed, network: RoadNetwork = .bangkok, warm: Bool = true) {
        self.seed = seed
        self.network = network
        rng = SeededRandom(seed: seed)
        signals = network.nodes.map { Signal(index: $0.id) }
        edges = network.roads.map { road in
            EdgeState(capacity: Self.nominalCapacity(road), admissionLimit: Self.nominalCapacity(road), speed: road.speed)
        }
        if warm {
            seedTraffic()
            for _ in 0..<(network.isMetro ? 35 : 75) { step() }
            time = 0
            for index in vehicles.indices {
                let vehicle = vehicles[index]
                vehicles[index] = Vehicle(id: vehicle.id, kind: vehicle.kind, origin: vehicle.origin,
                    destination: vehicle.destination, route: vehicle.route, leg: vehicle.leg,
                    progress: vehicle.progress, speed: vehicle.speed, departure: 0, school: false,
                    lastRouteCheck: 0, busDwelled: vehicle.busDwelled)
            }
            pending.removeAll()
            recentCompletions.removeAll()
        }
        metrics = Metrics(departed: vehicles.count)
        observedTime = 0
        riskIntegral = 0
        queueIntegral = 0
        refreshMetrics()
    }

    static func nominalCapacity(_ road: Road) -> Int { max(10, min(44, Int(road.length / 27) * road.lanes)) }

    private mutating func seedTraffic() {
        for road in network.roads {
            let central = [5,6,9,10,13,14].contains(road.to)
            let count: Int
            if network.isMetro {
                let nearAnchor = network.demandOrigins.contains(road.to)
                guard road.length > 28, road.id.isMultiple(of: 17) || (nearAnchor && road.level <= 2) else { continue }
                count = min(edges[road.id].capacity - 1, nearAnchor ? 6 : 2)
            } else {
                count = min(edges[road.id].capacity - 1, central ? 11 : 5)
            }
            for i in 0..<count {
                let destination: Int
                if network.isMetro {
                    let options = network.backgroundDestinations[road.to]
                    destination = options[rng.index(options.count)]
                } else {
                    destination = (road.to + 2 + rng.index(network.nodes.count - 2)) % network.nodes.count
                }
                let draw = rng.next()
                let kind: VehicleKind = draw < 0.34 && road.classes.contains(.motorcycle) ? .motorcycle : (draw > 0.95 && road.classes.contains(.bus) ? .bus : .car)
                guard let path = route(from: road.to, to: destination, kind: kind) else { continue }
                let v = Vehicle(id: nextID, kind: kind, origin: road.from, destination: destination,
                    route: [road.id] + path, progress: road.length * (Double(i) + 0.3) / Double(count),
                    speed: road.speed, departure: 0, school: false, lastRouteCheck: 0)
                nextID += 1
                vehicles.append(v)
                edges[road.id].occupancy += 1
            }
        }
    }

    public func travelCost(_ id: Int, kind: VehicleKind = .car, priority: Bool = false, variant: Int = 0) -> Double {
        let road = network.roads[id]
        let state = edges[id]
        guard !state.closed, road.classes.contains(kind) else { return .infinity }
        let velocity = max(1.6, state.speed * kind.speedFactor)
        let signal = network.nodes[road.to].signal
        let priorityWeight = priority && kind == .ambulance ? 0.30 : 1.0
        var downstream = 1.0
        for candidate in network.outgoing[road.to] where !edges[candidate].closed {
            downstream = min(downstream, edges[candidate].saturation)
            if downstream == 0 { break }
        }
        let queueCost = Double(state.queue) * (priorityWeight < 1 ? 1.25 : 2.8)
        let variation = strategy.distribute && kind != .ambulance ? Double((id * 11 + variant * 7) % 13) * 0.9 : 0
        return road.length / velocity + queueCost + (signal ? parameters.cycle * 0.23 * priorityWeight : 0)
            + downstream * 13 + state.flood * 30 + state.risk.score * (kind == .ambulance ? 0.32 : 0.14) + variation
    }

    public func route(from: Int, to: Int, kind: VehicleKind = .car, priority: Bool = false, variant: Int = 0) -> [Int]? {
        guard network.nodes.indices.contains(from), network.nodes.indices.contains(to) else { return nil }
        if from == to { return [] }
        var costs = Array(repeating: Double.infinity, count: network.nodes.count)
        var parents = Array(repeating: -1, count: network.nodes.count)
        let destination = network.nodes[to].point
        let maxVelocity = 34.0
        var frontier = RouteFrontier()
        costs[from] = 0
        frontier.push(.init(node: from, cost: 0, estimate: 0))
        while let entry = frontier.pop() {
            guard entry.cost == costs[entry.node] else { continue }
            if entry.node == to { break }
            for edge in network.outgoing[entry.node] {
                let next = network.roads[edge].to
                let cost = entry.cost + travelCost(edge, kind: kind, priority: priority, variant: variant)
                if cost < costs[next] {
                    costs[next] = cost
                    parents[next] = edge
                    let optimistic = network.isMetro ? network.nodes[next].point.distance(to: destination) / maxVelocity : 0
                    frontier.push(.init(node: next, cost: cost, estimate: cost + optimistic))
                }
            }
        }
        guard parents[to] >= 0 else { return nil }
        var path: [Int] = []
        var cursor = to
        while cursor != from {
            let edge = parents[cursor]
            path.append(edge)
            cursor = network.roads[edge].from
        }
        return path.reversed()
    }

    public func eta(_ route: [Int], kind: VehicleKind = .ambulance, priority: Bool = false) -> Double {
        route.reduce(0) { $0 + travelCost($1, kind: kind, priority: priority) }
    }

    @discardableResult
    public mutating func sendAmbulance(from: Int, to: Int) -> Bool {
        guard dispatch == nil || dispatch?.arrived != nil, from != to,
              let path = route(from: from, to: to, kind: .ambulance) else { return false }
        let normal = eta(path)
        let priorityPath = route(from: from, to: to, kind: .ambulance, priority: true)
        let priorityEstimate = priorityPath.map { eta($0, priority: true) }
        dispatch = Dispatch(id: nextID, origin: from, destination: to, time: time, baseline: path, baselineETA: normal,
                            recommendedETA: priorityEstimate)
        enqueue(kind: .ambulance, from: from, to: to)
        refreshMetrics()
        return true
    }

    public mutating func apply(_ plan: Strategy) {
        strategy = plan
        refreshConditions()
        guard var mission = dispatch, mission.arrived == nil else { return }
        if let index = vehicles.firstIndex(where: { $0.id == mission.id }), let edge = vehicles[index].edge {
            let road = network.roads[edge]
            if let remaining = route(from: road.to, to: mission.destination, kind: .ambulance, priority: plan.priority) {
                if Array(vehicles[index].route.dropFirst(vehicles[index].leg + 1)) != remaining { mission.reroutes += 1 }
                mission.recommendedETA = (road.length - vehicles[index].progress) / max(1.5, edges[edge].speed) + eta(remaining, priority: plan.priority)
                vehicles[index].route = [edge] + remaining
                vehicles[index].leg = 0
            }
        } else if let path = route(from: mission.origin, to: mission.destination, kind: .ambulance, priority: plan.priority) {
            mission.recommendedETA = eta(path, priority: plan.priority)
        }
        dispatch = mission
    }

    public mutating func setRain(_ value: Double) {
        parameters.rain = min(1, max(0, value))
        if parameters.rain > 0 && rainStart == nil { rainStart = time }
        if parameters.rain == 0 { rainStart = nil }
        refreshConditions()
        metrics.accessibleRoutes = reachablePairs()
        refreshMetrics()
    }

    public mutating func setObstruction(_ edge: Int?) {
        obstruction = edge
        strategy.clearObstruction = false
        refreshConditions()
    }

    public mutating func toggleClosure(_ id: Int) {
        if manualClosures.contains(id) { manualClosures.remove(id) } else { manualClosures.insert(id) }
        refreshConditions()
        metrics.accessibleRoutes = reachablePairs()
        refreshMetrics()
    }

    public mutating func triggerSchool(site: Int = RoadNetwork.school, secondWave: Bool = false) {
        guard schoolStart == nil, network.pickupSites.contains(site) else { return }
        pickupSite = site
        schoolStart = time
        let origins = site == RoadNetwork.school ? [0, 2, 4, 5, 7, 11, 12, 13, 14, 15, 17, 19]
            : network.backgroundDestinations[site]
        pickups = (0..<Int(parameters.schoolSize)).map { index in
            let window = (index * 7 + 3) % 6
            let offset = secondWave && index >= Int(parameters.schoolSize) / 2 ? 490 : 0
            let nearSchool = secondWave && site == RoadNetwork.school && offset == 0 && !index.isMultiple(of: 5)
            let origin = nearSchool ? [9, 11, 14][index % 3] : origins[(index * 7 + index / 11) % origins.count]
            let departure = nearSchool ? time + 6 + index * 37 % 100
                                       : time + offset + 24 + index * 37 % (offset == 0 ? 170 : 110)
            return Pickup(id: index, origin: origin, baseline: departure,
                staggered: time + offset + 24 + window * 95 + (index * 13) % 84,
                window: window)
        }
    }

    public var schoolReleased: Int { releasedPickups.count }

    public func schoolDemand(staggered: Bool) -> [Int] {
        var counts = Array(repeating: 0, count: 20)
        guard let schoolStart else { return counts }
        for pickup in pickups {
            let useSchedule = staggered && !releasedPickups.contains(pickup.id)
            let second = (useSchedule ? max(time, pickup.staggered) : pickup.baseline) - schoolStart
            if second >= 0 { counts[min(counts.count - 1, second / 60)] += 1 }
        }
        return counts
    }

    private mutating func enqueue(kind: VehicleKind, from: Int, to: Int, school: Bool = false) {
        guard from != to else { return }
        let v = Vehicle(id: nextID, kind: kind, origin: from, destination: to, route: [],
                        departure: time, school: school, lastRouteCheck: time)
        nextID += 1
        metrics.departed += 1
        pending.append(v)
    }

    private var originsNearPickup: Int {
        network.backgroundDestinations[pickupSite].first { $0 != pickupAnnex } ?? 7
    }

    private mutating func generate() {
        departureCredit += (network.isMetro ? 3.5 : 0.94) * parameters.demand * Double(Self.stepSeconds)
        while departureCredit >= 1 {
            departureCredit -= 1
            let from: Int
            let to: Int
            if network.isMetro {
                from = network.demandOrigins[rng.index(network.demandOrigins.count)]
                let nearby = network.backgroundDestinations[from]
                to = nearby[rng.index(nearby.count)]
            } else {
                from = rng.index(network.nodes.count)
                to = (from + 1 + rng.index(network.nodes.count - 1)) % network.nodes.count
            }
            let draw = rng.next()
            enqueue(kind: draw < parameters.motorcycles ? .motorcycle : (draw > 0.94 ? .bus : .car), from: from, to: to)
        }
        for pickup in pickups where !releasedPickups.contains(pickup.id) {
            let due = strategy.stagger ? pickup.staggered : pickup.baseline
            guard due <= time else { continue }
            releasedPickups.insert(pickup.id)
            let destination = strategy.dispersePickup && pickup.id.isMultiple(of: 3) ? pickupAnnex : pickupSite
            let from = pickup.origin == destination ? (network.isMetro ? originsNearPickup : 7) : pickup.origin
            enqueue(kind: .car, from: from, to: destination, school: true)
        }
    }

    public mutating func refreshConditions() {
        let onset = min(1, Double(max(0, time - (rainStart ?? time))) / 128)
        floodLevel = parameters.rain * (0.18 + 0.82 * onset)
        floodDepth = floodLevel * 0.43
        var accessChanged = false
        for road in network.roads {
            let id = road.id
            let wasClosed = edges[id].closed
            edges[id].flood = road.floodExposure * floodLevel
            edges[id].closed = manualClosures.contains(id) || edges[id].flood >= parameters.closureThreshold
            accessChanged = accessChanged || wasClosed != edges[id].closed
            edges[id].obstructed = obstruction == id && !strategy.clearObstruction
            let reduction = (edges[id].obstructed ? 0.48 : 1.0) * (1 - edges[id].flood * 0.60)
            edges[id].admissionLimit = max(3, Int(Double(Self.nominalCapacity(road)) * parameters.capacity * reduction))
            edges[id].capacity = max(edges[id].occupancy, edges[id].admissionLimit)
            let load = min(1.25, edges[id].saturation)
            let cap = strategy.calm && appliesCalming(to: road) ? min(road.speed, 8.5) : road.speed
            let occupancyFactor = load == 0 ? 1 : 1 - 0.76 * pow(load / 1.25, 1.72)
            let factor = occupancyFactor * (1 - 0.52 * edges[id].flood)
            edges[id].speed = edges[id].closed ? 2.4 : max(1.8, cap * factor * (edges[id].obstructed ? 0.7 : 1))
        }
        if accessChanged {
            metrics.accessibleRoads = edges.filter { !$0.closed }.count
            metrics.accessibleRoutes = reachablePairs()
            repairEmergencyPath()
        }
    }

    private mutating func repairEmergencyPath() {
        guard let mission = dispatch, mission.arrived == nil,
              let index = vehicles.firstIndex(where: { $0.id == mission.id }), let current = vehicles[index].edge,
              vehicles[index].route.dropFirst(vehicles[index].leg + 1).contains(where: { edges[$0].closed }),
              let route = route(from: network.roads[current].to, to: mission.destination, kind: .ambulance,
                                priority: strategy.priority) else { return }
        vehicles[index].route = [current] + route
        vehicles[index].leg = 0
        vehicles[index].lastRouteCheck = time
        dispatch?.reroutes += 1
    }

    private mutating func updateSignals() {
        var requests: [Int: Int] = [:]
        if strategy.priority, let mission = dispatch, mission.arrived == nil,
           let v = vehicles.first(where: { $0.id == mission.id }), let id = v.edge {
            let road = network.roads[id]
            if road.length - v.progress < max(170, v.speed * 21) { requests[road.to] = road.phase }
            if v.route.indices.contains(v.leg + 1) {
                let next = network.roads[v.route[v.leg + 1]]
                if next.length + road.length - v.progress < 400, !edges[next.id].closed { requests[next.to] = next.phase }
            }
        }
        for node in network.nodes where node.signal {
            let cycle = max(28, Int(parameters.cycle))
            let offset = strategy.greenWave ? node.id * 4 : node.id * 11
            var split = cycle / 2
            if strategy.adaptive || strategy.calm {
                var demand = [0, 0]
                for id in network.incoming[node.id] {
                    demand[network.roads[id].phase] += edges[id].queue * 3 + edges[id].occupancy
                }
                let bias = strategy.adaptive ? (demand[0] - demand[1]) / 4 : 0
                let calmBias = strategy.calm && (network.isMetro ? demand.max() ?? 0 >= 3 : [6, 9, 10, 14].contains(node.id)) ? -3 : 0
                split = min(cycle - Signal.minimumGreen, max(Signal.minimumGreen, split + bias + calmBias))
            }
            let normal = (time + offset) % cycle < split ? 0 : 1
            signals[node.id].advance(normal: normal, request: requests[node.id])
        }
    }

    public mutating func advance(seconds: Int) {
        for _ in 0..<(max(0, seconds) / Self.stepSeconds) { step() }
    }

    public mutating func step() {
        time += Self.stepSeconds
        refreshConditions()
        generate()
        updateSignals()
        let dt = Double(Self.stepSeconds)
        var groups = Array(repeating: [Int](), count: edges.count)
        for index in vehicles.indices {
            if let id = vehicles[index].edge { groups[id].append(index) }
        }
        var occupancy = edges.map(\.occupancy)
        var queues = Array(repeating: 0, count: edges.count)
        var brakes = queues
        var busDwells = queues
        var merges = queues
        var previousMergeEntry: [MergeEntry?] = Array(repeating: nil, count: edges.count)
        var served = Array(repeating: 0, count: network.nodes.count)
        var done: Set<Int> = []

        for road in network.roads where !groups[road.id].isEmpty {
            let id = road.id
            let receivingNode = road.to
            let capacity = max(1, road.lanes - (edges[id].obstructed ? 1 : 0))
            var crossing = 0
            var front = road.length + 7
            let sorted = groups[id].sorted {
                if vehicles[$0].progress == vehicles[$1].progress { return vehicles[$0].id < vehicles[$1].id }
                return vehicles[$0].progress > vehicles[$1].progress
            }
            for index in sorted {
                var v = vehicles[index]
                let remaining = road.length - v.progress
                if remaining < 220, receivingNode != v.destination {
                    let next = v.leg + 1 < v.route.count ? v.route[v.leg + 1] : nil
                    let blocked = next == nil || next.map { edges[$0].closed } == true
                    let revisit = time - v.lastRouteCheck >= (v.kind == .ambulance ? 18 : (strategy.distribute ? 44 : 100))
                    if blocked || revisit {
                        let result = route(from: receivingNode, to: v.destination, kind: v.kind,
                                           priority: strategy.priority, variant: v.id)
                        if let result {
                            if v.kind == .ambulance && result.first != next { dispatch?.reroutes += 1 }
                            v.route = [id] + result
                            v.leg = 0
                        }
                        v.lastRouteCheck = time
                    }
                }
                let desired = edges[id].speed * v.kind.speedFactor
                let stopAllowed = road.hasBusStop && (!strategy.relocateBusStop || !road.name.contains("Phetchaburi"))
                let dwell = v.kind == .bus && stopAllowed && !v.busDwelled && v.progress > road.length * 0.61
                if dwell { v.busDwelled = true; busDwells[id] += 1 }
                let separation = (v.kind == .motorcycle ? 3.5 : 6.5) / Double(road.lanes)
                let before = v.progress
                if !dwell { v.progress = max(before, min(road.length, min(front - separation, before + desired * dt))) }
                v.speed = (v.progress - before) / dt
                let canCross = crossing < capacity && served[receivingNode] < 4
                    && (!network.nodes[receivingNode].signal || signals[receivingNode].phase == road.phase)
                var moved = false
                if v.progress >= road.length - 0.01 {
                    let schoolIndex = receivingNode == pickupSite ? 0 : 1
                    if receivingNode == v.destination && canCross
                        && (!v.school || time >= schoolNextService[schoolIndex]) {
                        done.insert(index)
                        occupancy[id] -= 1
                        metrics.completed += 1
                        metrics.completedTravelSeconds += Double(time - v.departure)
                        recentCompletions.append(time)
                        if v.school {
                            schoolNextService[schoolIndex] = time + (schoolIndex == 0 ? 8 : 12)
                            metrics.schoolArrivals += 1
                        }
                        if v.kind == .ambulance { dispatch?.arrived = time }
                        crossing += 1
                        served[receivingNode] += 1
                        moved = true
                    } else if canCross, v.route.indices.contains(v.leg + 1) {
                        let next = v.route[v.leg + 1]
                        if !edges[next].closed && occupancy[next] < edges[next].admissionLimit {
                            if v.kind == .ambulance, signals[receivingNode].priority {
                                dispatch?.priorityNodes.insert(receivingNode)
                            }
                            if let entry = previousMergeEntry[next], entry.source != id,
                               entry.kind == .motorcycle || v.kind == .motorcycle,
                               abs(entry.speed - v.speed) >= 1.8 {
                                merges[next] += 1
                            }
                            previousMergeEntry[next] = MergeEntry(source: id, kind: v.kind, speed: v.speed)
                            occupancy[id] -= 1
                            occupancy[next] += 1
                            v.leg += 1
                            v.progress = 0
                            v.busDwelled = false
                            crossing += 1
                            served[receivingNode] += 1
                            moved = true
                        }
                    }
                }
                let delay = dt * max(0, 1 - v.speed / (road.speed * v.kind.speedFactor))
                v.delay += delay
                metrics.totalDelaySeconds += delay
                if vehicles[index].speed - v.speed > 4.0 { brakes[id] += 1 }
                if !moved {
                    front = v.progress
                    if v.speed < 1.7 && road.length - v.progress < 185 { queues[id] += 1 }
                }
                vehicles[index] = v
            }
        }
        if !done.isEmpty { vehicles = vehicles.enumerated().compactMap { done.contains($0.offset) ? nil : $0.element } }
        for id in edges.indices {
            edges[id].occupancy = occupancy[id]
            edges[id].queue = queues[id]
            edges[id].braking = brakes[id]
            edges[id].busDwell = busDwells[id]
            edges[id].motorcycleMerges = merges[id]
            edges[id].motorcycles = 0
        }
        admitPending(dt: dt)
        for v in vehicles where v.kind == .motorcycle {
            if let id = v.edge { edges[id].motorcycles += 1 }
        }
        updateRisk()
        observedTime += dt
        queueIntegral += Double(queues.reduce(0, +)) / Double(edges.count) * dt
        riskIntegral += edges.reduce(0) { $0 + $1.risk.score / 100 * Double($1.motorcycles) * dt }
        recentCompletions.removeAll { $0 <= time - 60 }
        refreshMetrics()
        metrics.schoolQueueExposure += Double(metrics.schoolQueued) * dt / 60
    }

    private struct MergeEntry {
        let source: Int
        let kind: VehicleKind
        let speed: Double
    }

    private mutating func admitPending(dt: Double) {
        var waiting: [Vehicle] = []
        let ordered = pending.sorted {
            $0.priority == $1.priority ? $0.id < $1.id : $0.priority > $1.priority
        }
        for var v in ordered {
            // An unchanged blocked OD is checked periodically, without affecting demand RNG.
            if (v.departure == time || v.kind == .ambulance || (time + v.id * 2) % 12 == 0),
               let path = route(from: v.origin, to: v.destination, kind: v.kind, priority: strategy.priority, variant: v.id),
               let first = path.first, edges[first].occupancy < edges[first].admissionLimit {
                v.route = path
                v.lastRouteCheck = time
                vehicles.append(v)
                edges[first].occupancy += 1
            } else {
                v.delay += dt
                metrics.totalDelaySeconds += dt
                waiting.append(v)
            }
        }
        pending = waiting
    }

    private func appliesCalming(to road: Road) -> Bool {
        if !network.isMetro { return [6, 9, 14, 10].contains(road.to) }
        return network.nodes[road.to].signal && (edges[road.id].risk.score >= 22 || edges[road.id].queue >= 3)
    }

    private mutating func updateRisk() {
        let visibility = max(1 - parameters.visibility, parameters.rain * 0.54)
        for road in network.roads {
            let id = road.id
            let state = edges[id]
            if network.isMetro, state.occupancy == 0 {
                edges[id].risk = RiskFactors(visibility: visibility, flood: state.flood)
                continue
            }
            var cross = 0
            for approach in network.incoming[road.to] where network.roads[approach].phase != road.phase {
                cross += edges[approach].queue
            }
            let calm = strategy.calm && appliesCalming(to: road)
            let mix = state.occupancy > state.motorcycles && state.motorcycles > 0 ? 1.0 : 0.0
            edges[id].risk = RiskFactors(
                motorcycles: min(1, Double(state.motorcycles) / 9),
                speedMix: min(1, (road.speed - state.speed * 0.55) / 11) * mix * (calm ? 0.53 : 1),
                conflict: min(1, Double(state.queue + cross) / 19) * (calm ? 0.54 : 1),
                braking: min(1, Double(state.braking) / 6),
                visibility: visibility,
                flood: state.flood, merges: min(1, Double(state.motorcycleMerges) / 2)
            )
        }
    }

    public func reachablePairs() -> Int {
        if network.isMetro && edges.allSatisfy({ !$0.closed }) { return network.possiblePairs }
        let anchors = network.isMetro ? network.connectivityAnchors : Array(network.nodes.indices)
        var total = 0
        var visited = Array(repeating: -1, count: network.nodes.count)
        for origin in anchors {
            visited[origin] = origin
            var frontier = [origin]
            while let node = frontier.popLast() {
                for id in network.outgoing[node] where !edges[id].closed {
                    let next = network.roads[id].to
                    if visited[next] != origin {
                        visited[next] = origin
                        frontier.append(next)
                    }
                }
            }
            total += anchors.reduce(-1) { $0 + (visited[$1] == origin ? 1 : 0) }
        }
        return total
    }

    private mutating func refreshMetrics() {
        metrics.time = time
        metrics.active = vehicles.count
        metrics.pending = pending.count
        metrics.meanQueue = observedTime > 0 ? queueIntegral / observedTime : 0
        metrics.riskExposure = riskIntegral / 60
        metrics.accessibleRoads = edges.filter { !$0.closed }.count
        if time == 0 { metrics.accessibleRoutes = reachablePairs() }
        metrics.schoolQueued = network.incoming[pickupSite].reduce(0) { $0 + edges[$1].queue }
            + network.incoming[pickupAnnex].reduce(0) { $0 + edges[$1].queue }
            + pending.filter(\.school).count
        metrics.spillbacks = edges.filter { $0.queue >= max(3, Int(Double($0.capacity) * 0.65)) }.count
        metrics.throughput = recentCompletions.count
        if let mission = dispatch {
            metrics.emergencySeconds = mission.arrived.map { Double($0 - mission.time) }
            metrics.priorityIntersections = mission.priorityNodes.count
            if mission.arrived != nil {
                metrics.emergencyState = "Arrived"
                metrics.emergencyRemaining = 0
            } else if let v = vehicles.first(where: { $0.id == mission.id }), let edge = v.edge {
                let remaining = v.route.dropFirst(v.leg + 1)
                let connected = network.roads[v.route.last ?? edge].to == mission.destination && remaining.allSatisfy { !edges[$0].closed }
                metrics.emergencyState = connected ? "En route" : "Waiting for access"
                metrics.emergencyRemaining = connected
                    ? network.roads[edge].length - v.progress + remaining.reduce(0) { $0 + network.roads[$1].length }
                    : nil
            } else {
                metrics.emergencyState = "Awaiting entry"
                metrics.emergencyRemaining = nil
            }
        }
    }
}
