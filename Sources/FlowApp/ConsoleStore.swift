import AppKit
import FlowCore
import Observation
import SwiftUI
import UniformTypeIdentifiers

enum Module: String, CaseIterable, Identifiable {
    case overview = "Overview", traffic = "Traffic", emergency = "Emergency"
    case safety = "Safety", flood = "Flood", schools = "Schools"
    case cameras = "Cameras", lab = "Simulation Lab", sources = "Data Sources"
    var id: String { rawValue }
    var topic: Topic? { Topic(rawValue: rawValue) }
    var icon: String {
        switch self {
        case .overview: "squareshape.split.2x2"
        case .traffic: "road.lanes"
        case .emergency: "cross.case"
        case .safety: "shield.lefthalf.filled"
        case .flood: "drop"
        case .schools: "graduationcap"
        case .cameras: "video"
        case .lab: "slider.horizontal.3"
        case .sources: "externaldrive.connected.to.line.below"
        }
    }
}

enum MapLayer: String, CaseIterable, Identifiable {
    case traffic = "Road congestion", vehicles = "Vehicles", signals = "Signals", risk = "Motorcycle risk"
    case cameras = "Public cameras", incidents = "District issues"
    case flood = "Flood extent", sites = "Hospitals and schools", routes = "Emergency routes"
    var id: String { rawValue }
    var color: Color {
        switch self {
        case .traffic: Theme.mint
        case .vehicles: Theme.text
        case .signals: Theme.amber
        case .risk: Theme.orange
        case .flood: Theme.blue
        case .sites: Theme.violet
        case .routes: Theme.cyan
        case .cameras: Theme.cyan
        case .incidents: Theme.amber
        }
    }
}

enum Basemap: String, CaseIterable, Codable, Identifiable {
    case vector = "Offline road map", standard = "Apple Standard", satellite = "Apple Satellite", hybrid = "Apple Hybrid"
    var id: String { rawValue }
    var isApple: Bool { self != .vector }
}

struct Camera: Equatable {
    var target = RoadNetwork.skylineCenter
    var width = 73_000.0
    var heading = 0.0
    var pitch = 0.0
    var revision = 0
}

enum Sheet: String, Identifiable {
    case settings, comparison, camera
    var id: String { rawValue }
}

@MainActor @Observable final class ConsoleStore {
    private let startingCity = City(network: .metropolitan)
    var city: City
    var module = Module.overview
    var events: [CityEvent] = []
    var comparison: Comparison?
    var demo: DemoSequence?
    var playback = true
    var speed = 5
    var layers = Set(MapLayer.allCases)
    var basemap = BuildVerification.outputDirectory == nil ? Basemap.satellite : Basemap.vector {
        didSet {
            if basemap.isApple && !oldValue.isApple { appleStatus = "Connecting" }
        }
    }
    var providerTraffic = false
    var appleStatus = "Standby"
    var camera = Camera()
    var selectedRoad: Int?
    var selectedEvent: Topic?
    var expanded: Set<String> = []
    var selectedDistrict: Int?
    var selectedEventID: String?
    var floodDetour: [Int] = []
    var selectedCamera: StreetCamera?
    var feedStatus = FeedStatus.loading
    var schoolSite = RoadNetwork.school
    var showLayers = false
    var presentation = false
    var evaluating = false
    var sheet: Sheet?
    var notice: String?
    var history: [Metrics] = []
    var dispatchOrigin = 4
    var dispatchDestination = 17
    var dispatchOrigins: [Int] {
        city.network.ambulanceOrigins.contains(dispatchOrigin)
            ? city.network.ambulanceOrigins : [dispatchOrigin] + city.network.ambulanceOrigins
    }
    var frames: [Int: Geo] = [:]
    var lastFrame = Date()
    var markers: [Int: String] = [:]
    private var monitor = EventMonitor()
    @ObservationIgnored private var lastPulse = Date()
    @ObservationIgnored private var credit = 0.0
    @ObservationIgnored private var lastEventScan = -1
    @ObservationIgnored private var decisionElapsed = 0.0
    @ObservationIgnored private var trialID = UUID()
    @ObservationIgnored private var trialTask: Task<Void, Never>?

    init() {
        city = startingCity
        events = monitor.scan(city)
        history = [city.metrics]
        markers = [0: "Scenario reset"]
        if BuildVerification.outputDirectory == nil,
           let data = UserDefaults.standard.data(forKey: "flow.map.preferences.v2"),
           let prefs = try? JSONDecoder().decode(Preferences.self, from: data) {
            basemap = prefs.basemap
            providerTraffic = prefs.providerTraffic
        }
    }

    private struct Preferences: Codable {
        let basemap: Basemap
        let providerTraffic: Bool
    }

    func savePreferences() {
        guard BuildVerification.outputDirectory == nil else { return }
        let prefs = Preferences(basemap: basemap, providerTraffic: providerTraffic)
        if let data = try? JSONEncoder().encode(prefs) {
            UserDefaults.standard.set(data, forKey: "flow.map.preferences.v2")
        }
    }

    var viewEvents: [CityEvent] {
        events.filter { event in
            (module.topic == nil || event.topic == module.topic)
                && (selectedDistrict == nil || event.districtID == nil || event.districtID == selectedDistrict)
        }
    }

    var eventPins: [CityEvent] {
        guard layers.contains(.incidents) else { return [] }
        return viewEvents.filter { $0.severity != .resolved }
    }

    var activeAct: DemoAct? { demo?.act }

    func showCamera(_ camera: StreetCamera, center: Bool = false) {
        selectedCamera = camera
        feedStatus = .loading
        if center, let point = camera.point { focus(point, width: 2200) }
        sheet = .camera
    }

    func updateFloodDetour() {
        guard layers.contains(.flood), layers.contains(.routes),
              module == .flood || selectedEvent == .flood,
              city.parameters.rain > 0 || !city.manualClosures.isEmpty else { floodDetour = []; return }
        if city.network.isMetro, let district = selectedDistrict, RoadNetwork.districts.indices.contains(district), district != 0 {
            let center = RoadNetwork.districts[district].point
            let anchors = city.network.connectivityAnchors.sorted {
                city.network.nodes[$0].point.distance(to: center) < city.network.nodes[$1].point.distance(to: center)
            }
            if let from = anchors.first, let to = anchors.dropFirst().first {
                floodDetour = city.route(from: from, to: to) ?? []
                return
            }
        }
        floodDetour = city.route(from: 4, to: 7) ?? []
    }

    var clock: String { Self.clock(city.time) }

    static func clock(_ time: Int) -> String {
        let t = 15 * 3600 + 30 * 60 + time
        return String(format: "%02d:%02d:%02d", t / 3600 % 24, t / 60 % 60, t % 60)
    }

    func select(_ module: Module) {
        self.module = module
        selectedRoad = nil
        selectedEvent = module.topic
        selectedEventID = nil
        selectedDistrict = nil
        updateFloodDetour()
        switch module {
        case .overview:
            layers.formUnion([.traffic, .vehicles, .signals, .sites])
        case .traffic: layers.insert(.traffic)
        case .emergency: layers.formUnion([.routes, .sites])
        case .safety: layers.insert(.risk)
        case .flood: layers.formUnion([.flood, .routes])
        case .cameras: layers.insert(.cameras)
        case .schools: layers.insert(.sites)
        default: break
        }
    }

    func focus(_ event: CityEvent) {
        selectedEvent = event.topic
        selectedEventID = event.id
        selectedRoad = nil
        expanded.insert(event.id)
        if event.topic == .flood { selectedDistrict = event.districtID }
        if let section = Module(rawValue: event.topic.rawValue), module != .overview && module != section {
            module = section
        }
        updateFloodDetour()
        focus(event.point, width: event.topic == .flood ? 6500 : 2900)
    }

    func focus(_ target: Geo, width: Double) {
        camera = Camera(target: target, width: width, heading: camera.heading, pitch: camera.pitch, revision: camera.revision + 1)
    }

    func cityView() {
        selectedDistrict = nil
        updateFloodDetour()
        focus(city.network.isMetro ? RoadNetwork.skylineCenter : RoadNetwork.bangkokCenter,
              width: city.network.isMetro ? 73_000 : 18_500)
    }

    func corridorView() { focus(RoadNetwork.corridorCenter, width: 6_800) }
    func zoom(_ factor: Double) {
        camera.width = min(115_000, max(700, camera.width * factor))
        camera.revision += 1
    }

    func selectRoad(_ id: Int) {
        selectedRoad = id
        selectedEvent = nil
        selectedEventID = nil
    }

    func reset(start: Bool = true) {
        trialTask?.cancel()
        trialTask = nil
        trialID = UUID()
        evaluating = false
        city = startingCity
        demo = nil
        comparison = nil
        playback = start
        speed = 5
        monitor = EventMonitor()
        module = .overview
        selectedRoad = nil
        selectedEvent = nil
        selectedEventID = nil
        selectedDistrict = nil
        expanded = []
        schoolSite = RoadNetwork.school
        dispatchOrigin = 4
        dispatchDestination = 17
        frames = [:]
        credit = 0
        decisionElapsed = 0
        sheet = nil
        notice = nil
        markers = [0: "Scenario reset"]
        history = [city.metrics]
        refresh()
        cityView()
    }

    func startDemo() {
        reset()
        layers = Set(MapLayer.allCases)
        demo = DemoSequence()
        speed = 10
        cityView()
    }

    func togglePlayback() {
        if demo?.finished == true {
            manual()
        } else {
            playback.toggle()
        }
    }

    func manual() {
        if evaluating {
            trialTask?.cancel()
            trialID = UUID()
            evaluating = false
        }
        demo = nil
        decisionElapsed = 0
        playback = true
        speed = 5
        notice = "Manual scenario control"
    }

    func nextAct() {
        guard demo != nil, demo?.finished == false, !evaluating else { return }
        if demo?.awaitingDecision == true { runTrials(apply: true); return }
        let current = demo?.act
        while demo?.act == current {
            if demo?.step(&city) == true { actChanged(); break }
            if demo?.finished == true { break }
        }
        frames = [:]
        refresh(sample: true)
    }

    func pulse(_ now: Date) {
        let elapsed = min(0.25, max(0, now.timeIntervalSince(lastPulse)))
        lastPulse = now
        guard playback, !evaluating else { return }
        if demo?.awaitingDecision == true {
            decisionElapsed += elapsed
            if decisionElapsed >= 8 { runTrials(apply: true) }
            return
        }
        if demo?.finished == true { return }
        credit += elapsed * Double(speed)
        guard credit >= Double(City.stepSeconds) else { return }
        frames = Dictionary(uniqueKeysWithValues: city.vehicles.compactMap { v in
            guard (camera.width < 13_000 || v.kind == .ambulance), let edge = v.edge else { return nil }
            return (v.id, city.network.roads[edge].position(v.progress, leftOffset: 4))
        })
        lastFrame = now
        while credit >= Double(City.stepSeconds) {
            credit -= Double(City.stepSeconds)
            if demo != nil {
                if demo?.step(&city) == true { actChanged(); break }
            } else {
                city.step()
            }
        }
        if demo?.act == .afternoon && city.time == 22 { corridorView() }
        if demo?.act == .rescue && city.time.isMultiple(of: 20),
           let v = city.vehicles.first(where: { $0.id == city.dispatch?.id }), let edge = v.edge {
            focus(city.network.roads[edge].position(v.progress), width: 3400)
        }
        let sample = city.time / 12 != (history.last?.time ?? 0) / 12
        refresh(sample: sample, scansIssues: city.time - lastEventScan >= 8)
    }

    func visualPosition(_ v: Vehicle, at date: Date) -> Geo? {
        guard let id = v.edge else { return nil }
        let current = city.network.roads[id].position(v.progress, leftOffset: 4)
        guard playback, let previous = frames[v.id], previous.distance(to: current) < 110 else { return current }
        let duration = min(0.36, Double(City.stepSeconds) / Double(speed))
        return previous.toward(current, fraction: min(1, max(0, date.timeIntervalSince(lastFrame)) / duration))
    }

    private func actChanged() {
        guard let act = demo?.act else { return }
        markers[city.time] = act.title
        selectedRoad = nil
        selectedEvent = act.topic
        if let topic = act.topic, let section = Module(rawValue: topic.rawValue) { select(section) }
        switch act {
        case .pickup: focus(city.network.nodes[RoadNetwork.school].point, width: 3800)
        case .rain: focus(RoadNetwork.floodCenter, width: 4450)
        case .safety: if let risk = Intelligence.observe(city).first(where: { $0.topic == .safety && ($0.districtID == 0 || $0.districtID == nil) }) { focus(risk.point, width: 3600) }
        case .rescue: focus(city.network.nodes[4].point, width: 4300)
        case .optimise:
            select(.overview)
            decisionElapsed = 0
            credit = 0
        case .results:
            playback = false
            select(.lab)
            sheet = .comparison
        default: break
        }
    }

    func refresh(sample: Bool = false, scansIssues: Bool = true) {
        if scansIssues {
            lastEventScan = city.time
            events = monitor.scan(city)
            updateFloodDetour()
        }
        if sample {
            history.append(city.metrics)
            if history.count > 120 { history.removeFirst(history.count - 120) }
        }
    }

    func intervention(_ topic: Topic) {
        guard !evaluating else { return }
        var plan = city.strategy
        switch topic {
        case .traffic:
            plan.adaptive = true; plan.greenWave = true; plan.clearObstruction = city.obstruction != nil
        case .emergency: plan.priority = true
        case .safety: plan.calm = true
        case .flood: plan.distribute = true
        case .schools: plan.stagger = true; plan.dispersePickup = true
        }
        city.apply(plan)
        notice = "\(topic.rawValue) intervention applied in simulation"
        markers[city.time] = "\(topic.rawValue) intervention"
        refresh()
    }

    func runTrials(apply: Bool) {
        guard !evaluating else { return }
        evaluating = true
        notice = nil
        let snapshot = city
        let id = UUID()
        trialID = id
        trialTask = Task { [weak self] in
            let outcome = await Task.detached(priority: .userInitiated) { Intelligence.evaluate(snapshot) }.value
            guard let self, self.trialID == id, !Task.isCancelled else { return }
            self.evaluating = false
            self.comparison = outcome
            if self.demo?.awaitingDecision == true {
                self.demo?.apply(outcome, to: &self.city)
                self.markers[self.city.time] = outcome.best.name
                self.notice = outcome.best.name == "Baseline" ? "Trials recommend keeping the current plan" : "\(outcome.best.name) applied"
            } else if apply {
                self.city.apply(outcome.best.strategy)
                self.markers[self.city.time] = outcome.best.name
                self.notice = outcome.best.name == "Baseline" ? "Trials recommend keeping the current plan" : "\(outcome.best.name) applied"
                self.sheet = .comparison
            } else {
                self.sheet = .comparison
            }
            self.refresh()
        }
    }

    func applyComparison() {
        guard !evaluating, let comparison else { return }
        city.apply(comparison.best.strategy)
        markers[city.time] = comparison.best.name
        notice = "Applied \(comparison.best.name) to the current state"
        refresh()
        sheet = nil
    }

    func triggerSchool() {
        guard !evaluating else { return }
        city.triggerSchool(site: schoolSite)
        markers[city.time] = "School pickup"
        focus(city.network.nodes[city.pickupSite].point, width: 3650)
        refresh()
    }

    func setRain(_ value: Double, focusMap: Bool = false) {
        guard !evaluating else { return }
        let wasDry = city.parameters.rain == 0
        city.setRain(value)
        if wasDry && value > 0 { markers[city.time] = "Rain onset" }
        if focusMap { focus(RoadNetwork.floodCenter, width: 4250) }
        refresh()
    }

    func sendAmbulance() {
        guard !evaluating else { return }
        if city.sendAmbulance(from: dispatchOrigin, to: dispatchDestination) {
            markers[city.time] = "Ambulance dispatch"
            focus(city.network.nodes[dispatchOrigin].point, width: 4200)
            notice = "Simulated ambulance dispatched"
        } else {
            notice = "Dispatch unavailable while a mission is active or no route exists"
        }
        refresh()
    }

    func export(json: Bool) {
        let panel = NSSavePanel()
        panel.allowedContentTypes = json ? [.json] : [.commaSeparatedText]
        panel.nameFieldStringValue = json ? "FLOW-scenario.json" : "FLOW-scenario.csv"
        panel.begin { [weak self] response in
            guard response == .OK, let url = panel.url, let self else { return }
            do {
                let data: Data
                if json {
                    let encoder = JSONEncoder()
                    encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
                    let record = ScenarioExport(seed: self.city.seed, clock: self.clock,
                        parameters: self.city.parameters, strategy: self.city.strategy,
                        metrics: self.city.metrics, comparison: self.comparison)
                    data = try encoder.encode(record)
                } else if let result = self.comparison {
                    let rows = result.candidates.map { trial in
                        "\(trial.name),\(result.seed),\(result.started),\(result.horizon),\(trial.completed),\(trial.departures),\(trial.delaySeconds),\(trial.queue),\(trial.risk),\(trial.accessibleRoutes),\(trial.emergencySeconds.map { String($0) } ?? ""),\(trial.eligible)"
                    }
                    data = Data((["plan,seed,started_at_sim_seconds,horizon_seconds,completed,cohort,delay_seconds,mean_queue,risk_motorcycle_minutes,reachable_pairs,ambulance_seconds,eligible"] + rows).joined(separator: "\n").utf8)
                } else {
                    let m = self.city.metrics
                    data = Data("seed,time_ict,active,pending,departed,completed,delay_seconds,mean_queue,risk_motorcycle_minutes,reachable_pairs\n\(self.city.seed),\(self.clock),\(m.active),\(m.pending),\(m.departed),\(m.completed),\(m.totalDelaySeconds),\(m.meanQueue),\(m.riskExposure),\(m.accessibleRoutes)\n".utf8)
                }
                try data.write(to: url, options: .atomic)
                self.notice = "Scenario exported"
            } catch {
                self.notice = "Could not export the scenario"
            }
        }
    }
}

private struct ScenarioExport: Codable {
    let seed: UInt64
    let clock: String
    let parameters: Parameters
    let strategy: Strategy
    let metrics: Metrics
    let comparison: Comparison?
}
