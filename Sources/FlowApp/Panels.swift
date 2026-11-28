import Charts
import FlowCore
import SwiftUI

struct IntelligencePanel: View {
    @Bindable var store: ConsoleStore

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 7) {
                HStack {
                    Label(store.module == .overview ? "CITY INTELLIGENCE" : "CITY WORKSPACE", systemImage: "waveform.path")
                        .micro(Theme.cyan)
                    Spacer()
                    if store.module != .lab && store.module != .sources && store.module != .cameras {
                        StatusTag(title: "\(store.viewEvents.count) SIGNALS", color: Theme.blue)
                    }
                }
                Text(store.module == .overview ? "Network briefing" : store.module.rawValue)
                    .font(.system(size: 21, weight: .bold)).tracking(-0.38)
            }
            .padding(.horizontal, 15).padding(.vertical, 15)
            Hairline()
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if store.selectedRoad != nil { RoadInspector(store: store) }
                    switch store.module {
                    case .overview: overview
                    case .traffic: traffic
                    case .emergency: emergency
                    case .safety: safety
                    case .flood: flood
                    case .schools: schools
                    case .cameras: cameras
                    case .lab: lab
                    case .sources: sources
                    }
                    if store.module != .lab && store.module != .sources && store.module != .cameras {
                        if store.city.network.isMetro {
                            Picker("Area", selection: $store.selectedDistrict) {
                                Text("All Bangkok areas").tag(Optional<Int>.none)
                                ForEach(RoadNetwork.districts) { area in Text(area.name).tag(Optional(area.id)) }
                            }
                            .onChange(of: store.selectedDistrict) { _, area in
                                store.updateFloodDetour()
                                if let area { store.focus(RoadNetwork.districts[area].point, width: 11_500) }
                            }
                        }
                        SectionCaption(title: "PRIORITISED SIGNALS", trailing: "ICT")
                            .padding(.top, 3)
                        if store.viewEvents.isEmpty {
                            Text("No active signal for this module.")
                                .font(.system(size: 11)).foregroundStyle(Theme.muted)
                                .padding(12).frame(maxWidth: .infinity, alignment: .leading).panelSurface(Theme.background)
                        }
                        ForEach(store.viewEvents) { event in EventTile(store: store, event: event) }
                    }
                }
                .padding(13)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            Hairline()
            HStack(spacing: 7) {
                Image(systemName: "cpu").foregroundStyle(Theme.cyan)
                Text("RULES + SIMULATION TRIALS").micro(Theme.muted, size: 8)
                Spacer()
                Text("LOCAL").micro(Theme.mint, size: 8)
            }.font(.system(size: 10)).padding(12)
        }
        .background(Theme.surface)
    }

    private var overview: some View {
        let m = store.city.metrics
        let busy = store.city.edges.filter { $0.saturation >= 0.39 || $0.queue >= 3 }.count
        let held = store.city.edges.reduce(0) { $0 + $1.queue }
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Corridor activity").font(.system(size: 13, weight: .semibold))
                Spacer()
                Text("+\(duration(Double(store.city.time)))").micro(Theme.cyan, size: 9)
            }
            Sparkline(values: store.history.suffix(40).map { Double($0.active) }, tint: Theme.cyan)
                .frame(height: 32).background(Theme.cyan.opacity(0.035), in: RoundedRectangle(cornerRadius: 3))
            HStack(spacing: 0) {
                mini("\(busy)", "Busy links", Theme.amber)
                mini("\(held)", "In queues", Theme.blue)
                mini("\(m.completed)", "Completed", Theme.mint)
            }
        }.padding(11).panelSurface(Theme.background)
    }

    private func mini(_ value: String, _ label: String, _ color: Color) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(value).font(.system(size: 17, weight: .semibold, design: .monospaced)).foregroundStyle(color)
            Text(label).font(.system(size: 9)).foregroundStyle(Theme.muted).lineLimit(1)
        }.frame(maxWidth: .infinity, alignment: .leading)
    }

    private var traffic: some View {
        VStack(alignment: .leading, spacing: 10) {
            dataRow("Mean completed travel", duration(store.city.metrics.averageTravel))
            dataRow("Delay accumulated", String(format: "%.2f vehicle-hours", store.city.metrics.hoursLost))
            dataRow("Spillback links", "\(store.city.metrics.spillbacks)")
            Hairline()
            ForEach(corridorRows, id: \.0) { name, count in
                HStack {
                    Text(name).font(.system(size: 11))
                    Spacer()
                    Text("\(count) queued").micro(count >= 6 ? Theme.amber : Theme.muted, size: 9)
                }
            }
            Hairline()
            Button(store.city.obstruction != nil && !store.city.strategy.clearObstruction ? "Remove lane obstruction" : "Simulate lane obstruction") {
                let obstructed = store.city.obstruction != nil && !store.city.strategy.clearObstruction
                store.city.setObstruction(obstructed ? nil : store.selectedRoad ?? store.city.network.defaultObstruction)
                store.markers[store.city.time] = obstructed ? "Obstruction removed" : "Lane obstruction"
                store.refresh()
            }.buttonStyle(ConsoleButton(compact: true)).disabled(store.evaluating)
            Button(store.city.strategy.relocateBusStop ? "Restore Phetchaburi bus stop" : "Test bus stop relocation") {
                var plan = store.city.strategy
                plan.relocateBusStop.toggle()
                store.city.apply(plan)
                store.refresh()
            }.buttonStyle(ConsoleButton(compact: true)).disabled(store.evaluating)
        }.padding(12).panelSurface(Theme.background)
    }

    private var corridorRows: [(String, Int)] {
        ["Sukhumvit Road", "Phetchaburi Road", "Asok Montri Road", "Rama IV Road"].map { name in
            (name, store.city.network.roads.filter { $0.name.contains(name) }.reduce(0) { $0 + store.city.edges[$1.id].queue })
        }
    }

    private var emergency: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Simulated dispatch").font(.system(size: 13, weight: .semibold))
            Picker("Origin", selection: $store.dispatchOrigin) {
                ForEach(store.dispatchOrigins, id: \.self) { point in
                    Text(store.city.network.nodes[point].name).tag(point)
                }
            }
            Picker("Hospital", selection: $store.dispatchDestination) {
                ForEach(store.city.network.hospitalStops, id: \.self) { point in
                    Text(store.city.network.nodes[point].name).tag(point)
                }
            }
            Button { store.sendAmbulance() } label: { Label("Dispatch ambulance", systemImage: "cross.case") }
                .buttonStyle(ConsoleButton(prominent: true, compact: true))
                .disabled(store.evaluating || (store.city.dispatch != nil && store.city.dispatch?.arrived == nil))
            Hairline()
            let m = store.city.metrics
            dataRow("Mission", m.emergencyState, Theme.cyan)
            dataRow("Baseline estimate", duration(store.city.dispatch?.baselineETA))
            dataRow("Priority estimate", duration(store.city.dispatch?.recommendedETA))
            dataRow("Actual elapsed", duration(m.emergencySeconds))
            dataRow("Distance remaining", m.emergencyRemaining.map { String(format: "%.2f km", $0 / 1000) } ?? "—")
            dataRow("Priority crossings", "\(m.priorityIntersections)")
            dataRow("Network delay", String(format: "%.1f s / trip", m.averageDelay))
        }.padding(12).panelSurface(Theme.background)
    }

    private var safety: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Motorcycle exposure model").font(.system(size: 13, weight: .semibold))
            Text("Scores combine motorcycle density, speed mix, conflicting queues, braking, visibility, merging and flood exposure. The scale is a relative indicator.")
                .font(.system(size: 11)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            slider("Visibility", value: parameters(\.visibility), in: 0.18...1) { "\(Int($0 * 100))%" }
            Button("Simulate reduced visibility") {
                store.city.parameters.visibility = 0.43
                store.markers[store.city.time] = "Visibility reduced"
                store.refresh()
            }.buttonStyle(ConsoleButton(compact: true)).disabled(store.evaluating)
            Hairline()
            StatusTag(title: "VIDEO DETECTION UNAVAILABLE", color: Theme.muted, dot: false)
            Text("Video analysis requires a licensed vehicle detector and footage.")
                .font(.system(size: 10)).foregroundStyle(Theme.muted)
        }.padding(12).panelSurface(Theme.background)
    }

    private var flood: some View {
        VStack(alignment: .leading, spacing: 10) {
            slider("Rainfall intensity", value: Binding(get: { store.city.parameters.rain }, set: { store.setRain($0) }), in: 0...1) { "\(Int($0 * 100))%" }
            slider("Closure threshold", value: parameters(\.closureThreshold), in: 0.28...0.95) { "\(Int($0 * 100))%" }
            HStack {
                Button { store.setRain(0.94, focusMap: true) } label: { Label("Trigger flash flood", systemImage: "cloud.heavyrain") }
                    .buttonStyle(ConsoleButton(prominent: true, tint: Theme.blue, compact: true))
                Button("Clear rain") { store.setRain(0) }.buttonStyle(ConsoleButton(compact: true))
            }.disabled(store.evaluating)
            Hairline()
            dataRow("Model peak depth", "\(Int(store.city.floodDepth * 100)) cm", Theme.blue)
            dataRow("Open links", "\(store.city.metrics.accessibleRoads)/\(store.city.network.roads.count)")
            dataRow("Reachable anchor pairs", "\(store.city.metrics.accessibleRoutes)")
            Text("The flood zone and depth are synthetic scenario inputs.")
                .font(.system(size: 10)).foregroundStyle(Theme.muted)
        }.padding(12).panelSurface(Theme.background)
    }

    private var schools: some View {
        VStack(alignment: .leading, spacing: 10) {
            if store.city.network.pickupSites.count > 1 {
                Picker("School", selection: $store.schoolSite) {
                    ForEach(store.city.network.pickupSites, id: \.self) { id in
                        Text(store.city.network.nodes[id].name).tag(id)
                    }
                }.disabled(store.city.schoolStart != nil)
            }
            slider("Pickup participants", value: parameters(\.schoolSize), in: 40...340) { "\(Int($0))" }
                .disabled(store.city.schoolStart != nil)
            Button { store.triggerSchool() } label: { Label("Activate pickup surge", systemImage: "graduationcap") }
                .buttonStyle(ConsoleButton(prominent: true, tint: Theme.violet, compact: true))
                .disabled(store.city.schoolStart != nil || store.evaluating)
            Hairline()
            dataRow("Departed / synthetic cohort", "\(store.city.schoolReleased)/\(store.city.pickups.count)", Theme.violet)
            dataRow("Queued on pickup approaches", "\(store.city.metrics.schoolQueued)")
            dataRow("Curb service", "1 per 8 s · annex 1 per 12 s")
            dataRow("Staggered windows", "6 × 95 s per wave")
            if store.city.schoolStart != nil {
                PickupChart(city: store.city)
            } else {
                Text("Activate the surge to preview departures by minute and the proposed staggered schedule.")
                    .font(.system(size: 10)).foregroundStyle(Theme.muted)
            }
        }.padding(12).panelSurface(Theme.background)
    }

    private var lab: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 10) {
                SectionCaption(title: "MODEL INPUTS")
                slider("Traffic demand", value: parameters(\.demand), in: 0.12...2.2) { String(format: "%.2f×", $0) }
                slider("Motorcycle share", value: parameters(\.motorcycles), in: 0...0.85) { "\(Int($0 * 100))%" }
                slider("Road capacity", value: parameters(\.capacity), in: 0.50...1.65) { String(format: "%.2f×", $0) }
                slider("Signal cycle", value: parameters(\.cycle), in: 30...110) { "\(Int($0)) s" }
                slider("Rainfall", value: Binding(get: { store.city.parameters.rain }, set: { store.setRain($0) }), in: 0...1) { "\(Int($0 * 100))%" }
                slider("School demand", value: parameters(\.schoolSize), in: 40...340) { "\(Int($0))" }
                    .disabled(store.city.schoolStart != nil)
                Toggle("Emergency priority", isOn: strategy(\.priority))
                Toggle("Staggered school pickup", isOn: strategy(\.stagger))
                Toggle("Adaptive signal timings", isOn: strategy(\.adaptive))
                Button(store.city.manualClosures.contains(store.selectedRoad ?? store.city.network.defaultClosure) ? "Reopen selected or default link" : "Close selected or default link") {
                    store.city.toggleClosure(store.selectedRoad ?? store.city.network.defaultClosure)
                    store.markers[store.city.time] = "Road access changed"
                    store.refresh()
                }.buttonStyle(ConsoleButton(compact: true))
                Text("Select a road anywhere on the map to change the closure target.")
                    .font(.system(size: 10)).foregroundStyle(Theme.muted)
            }.padding(12).panelSurface(Theme.background).disabled(store.evaluating)
            VStack(alignment: .leading, spacing: 9) {
                SectionCaption(title: "EQUIVALENT TRIALS", trailing: "12 MIN")
                Text("Clone this state and test baseline plus five strategies with identical background demand.")
                    .font(.system(size: 11)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                Button { store.runTrials(apply: false) } label: { Label("Run comparison", systemImage: "chart.bar.xaxis") }
                    .buttonStyle(ConsoleButton(prominent: true, compact: true)).disabled(store.evaluating)
                if store.comparison != nil {
                    Button("Inspect previous result") { store.sheet = .comparison }.buttonStyle(ConsoleButton(compact: true))
                }
                Hairline()
                HStack {
                    Button("Export JSON") { store.export(json: true) }.buttonStyle(ConsoleButton(compact: true))
                    Button("Export CSV") { store.export(json: false) }.buttonStyle(ConsoleButton(compact: true))
                }
            }.padding(12).panelSurface(Theme.background)
        }
    }

    private var cameras: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionCaption(title: "PUBLIC STREET CAMERAS")
            ForEach(StreetCamera.all.filter { $0.point != nil }) { camera in
                cameraRow(camera)
            }
            SectionCaption(title: "AGENCY CCTV VIEWERS")
            ForEach(StreetCamera.all.filter { $0.point == nil }) { camera in
                cameraRow(camera)
            }
        }
    }

    private func cameraRow(_ camera: StreetCamera) -> some View {
        Button { store.showCamera(camera, center: true) } label: {
            HStack(spacing: 9) {
                Image(systemName: camera.point == nil ? "map" : "video.fill")
                    .foregroundStyle(Theme.cyan).frame(width: 20)
                VStack(alignment: .leading, spacing: 4) {
                    Text(camera.name).font(.system(size: 12, weight: .semibold))
                    Text(camera.area + " · " + (camera.videoID == nil ? "Provider viewer" : "Video player"))
                        .font(.system(size: 10)).foregroundStyle(Theme.muted)
                }
                Spacer()
                Image(systemName: "chevron.right").font(.system(size: 9)).foregroundStyle(Theme.muted)
            }.padding(10).panelSurface(Theme.background)
        }.buttonStyle(.plain).accessibilityIdentifier("feed-\(camera.id)")
    }

    private var sources: some View {
        VStack(alignment: .leading, spacing: 10) {
            source("City simulation", category: "SIMULATED", color: Theme.mint,
                   details: "Local deterministic engine · Bangkok · current \(store.clock) ICT. No private feeds.",
                   link: nil)
            source("OpenStreetMap roads", category: "MAP DATA", color: Theme.blue,
                   details: store.city.network.isMetro
                       ? "ODbL 1.0 · compiled from the Geofabrik Thailand extract · \(store.city.network.snapshot)"
                       : "Road extract unavailable · Asok schematic in use.",
                   link: "https://www.openstreetmap.org/copyright")
            source("Public cameras", category: "PROVIDER", color: Theme.cyan,
                   details: "Publisher-operated video players and public agency CCTV viewers. Provider availability and refresh times vary.",
                   link: "https://www.highwaytraffic.go.th/DOHMobile/Modules/CCTV.aspx")
            source("Apple Maps", category: store.appleStatus == "Available" && store.basemap.isApple ? "LIVE" : (store.appleStatus == "Unavailable" ? "UNAVAILABLE" : "ON DEMAND"), color: Theme.blue,
                   details: "Geographic tiles and optional provider traffic. Traffic freshness is managed by Apple and numerical traffic data is unavailable.",
                   link: "https://developer.apple.com/documentation/mapkit")
            source("Bangkok Metropolitan Administration", category: "UNAVAILABLE", color: Theme.muted,
                   details: "Open-data portal and flood dashboards are reference links. Historical congestion dataset is excluded under its stated terms.",
                   link: "https://opendata.bangkok.go.th/")
            source("Historical observations", category: "UNAVAILABLE", color: Theme.muted,
                   details: "No verified historical road or weather observations are loaded.", link: nil)
            source("Schools and hospitals", category: "ESTIMATED", color: Theme.violet,
                   details: "Geographic anchors near the named Bangkok sites. The pickup annex is synthetic.",
                   link: "https://www.spsm.ac.th/pdf/SatitPSMInformation_2.pdf")
        }
    }

    private func source(_ title: String, category: String, color: Color, details: String, link: String?) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            StatusTag(title: category, color: color, dot: false)
            Text(title).font(.system(size: 12, weight: .semibold))
            Text(details).font(.system(size: 10)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            if let link, let url = URL(string: link) { Link("Provider reference ↗", destination: url).font(.system(size: 10)).foregroundStyle(Theme.cyan) }
        }.padding(10).frame(maxWidth: .infinity, alignment: .leading).panelSurface(Theme.background)
    }

    private func parameters(_ key: WritableKeyPath<Parameters, Double>) -> Binding<Double> {
        Binding(get: { store.city.parameters[keyPath: key] }, set: { value in
            guard !store.evaluating else { return }
            store.city.parameters[keyPath: key] = value
            store.city.refreshConditions()
            store.refresh()
        })
    }

    private func strategy(_ key: WritableKeyPath<Strategy, Bool>) -> Binding<Bool> {
        Binding(get: { store.city.strategy[keyPath: key] }, set: { value in
            guard !store.evaluating else { return }
            var plan = store.city.strategy
            plan[keyPath: key] = value
            store.city.apply(plan)
            store.refresh()
        })
    }

    private func slider(_ title: String, value: Binding<Double>, in range: ClosedRange<Double>,
                        display: (Double) -> String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            dataRow(title, display(value.wrappedValue))
            Slider(value: value, in: range) { Text(title) }.labelsHidden().tint(Theme.cyan)
        }.disabled(store.evaluating)
    }
}

struct RoadInspector: View {
    @Bindable var store: ConsoleStore

    var body: some View {
        if let id = store.selectedRoad, store.city.network.roads.indices.contains(id) {
            let road = store.city.network.roads[id]
            let state = store.city.edges[id]
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("ROAD INSPECTOR").micro(Theme.cyan)
                    Spacer()
                    IconControl(icon: "xmark", help: "Dismiss road inspector") { store.selectedRoad = nil }
                }
                Text(road.name).font(.system(size: 15, weight: .bold))
                Text("\(store.city.network.nodes[road.from].name) → \(store.city.network.nodes[road.to].name)")
                    .font(.system(size: 10)).foregroundStyle(Theme.muted)
                dataRow("Access", state.closed ? "Closed" : "Open", state.closed ? Theme.red : Theme.mint)
                dataRow("Speed · lanes", "\(Int(state.speed * 3.6)) km/h · \(road.lanes) estimated")
                dataRow("Occupancy · queue", "\(state.occupancy)/\(state.admissionLimit) · \(state.queue) queued")
                let full = store.city.network.outgoing[road.to].filter { store.city.edges[$0].saturation >= 0.85 }.count
                let signal = store.city.signals[road.to]
                let phase = store.city.network.nodes[road.to].signal ? (signal.phase == road.phase ? "Green" : signal.phase == -1 ? "Clearance" : "Held") : "Unsignalised"
                dataRow("Signal · downstream pressure", "\(phase) · \(full) links")
                dataRow("Exposure indicator", "\(Int(state.risk.score))/100", Theme.orange)
                if store.module == .safety {
                    ForEach(state.risk.contributions, id: \.0) { name, contribution in
                        dataRow(name, String(format: "%.1f points", contribution))
                    }
                }
                if state.obstructed || state.flood > 0.10 || state.busDwell > 0 {
                    let causes = [state.obstructed ? "Lane obstruction" : nil, state.flood > 0.10 ? "Flood capacity loss" : nil,
                                  state.busDwell > 0 ? "Bus dwell" : nil].compactMap { $0 }.joined(separator: " · ")
                    Text(causes).font(.system(size: 10)).foregroundStyle(Theme.amber)
                }
                Button(store.city.manualClosures.contains(id) ? "Remove manual closure" : "Close directed link") {
                    store.city.toggleClosure(id)
                    store.markers[store.city.time] = "Road access changed"
                    store.refresh()
                }.buttonStyle(ConsoleButton(compact: true)).disabled(store.evaluating)
                Button("Use as ambulance origin") {
                    store.dispatchOrigin = road.from
                    store.select(.emergency)
                }.buttonStyle(ConsoleButton(compact: true)).disabled(store.evaluating)
            }.padding(10).panelSurface(Theme.background)
        }
    }
}

struct EventTile: View {
    @Bindable var store: ConsoleStore
    let event: CityEvent

    var body: some View {
        let open = store.expanded.contains(event.id)
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 7) {
                Image(systemName: event.topic.icon).font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(event.topic.color).frame(width: 22, height: 22)
                    .background(event.topic.color.opacity(0.12), in: RoundedRectangle(cornerRadius: 4))
                Text(event.topic.rawValue.uppercased()).micro(event.topic.color, size: 9)
                Spacer()
                StatusTag(title: event.severity.rawValue.uppercased(), color: event.severity.color, dot: false)
            }
            Button { store.focus(event) } label: {
                HStack(alignment: .firstTextBaseline) {
                    Text(event.title).font(.system(size: 13, weight: .semibold))
                    Spacer()
                    Image(systemName: "location.viewfinder").font(.system(size: 12)).foregroundStyle(Theme.muted)
                }.contentShape(Rectangle())
            }.buttonStyle(.plain).help("Focus \(event.location) on the map")
            Text("\(event.location)  ·  \(ConsoleStore.clock(event.time))")
                .font(.system(size: 10)).foregroundStyle(Theme.muted)
            Text(event.evidence).font(.system(size: 11)).foregroundStyle(Theme.text.opacity(0.89))
                .fixedSize(horizontal: false, vertical: true)
            if open {
                Hairline()
                Text(event.impact).font(.system(size: 11)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                Text(event.quality).micro(Theme.subtle, size: 8).fixedSize(horizontal: false, vertical: true)
                Button { store.intervention(event.topic) } label: { Label(event.action, systemImage: "checkmark.circle") }
                    .buttonStyle(ConsoleButton(compact: true)).disabled(store.evaluating || event.severity == .resolved)
            }
            Button {
                if open { store.expanded.remove(event.id) } else { store.expanded.insert(event.id) }
            } label: {
                Label(open ? "Hide evidence" : "Evidence & intervention", systemImage: open ? "chevron.up" : "chevron.down")
                    .font(.system(size: 10, weight: .medium)).foregroundStyle(Theme.cyan)
            }.buttonStyle(.plain)
        }
        .padding(10)
        .panelSurface(Theme.background)
        .overlay(alignment: .leading) {
            RoundedRectangle(cornerRadius: 2).fill(event.topic.color.opacity(store.selectedEventID == event.id ? 0.9 : 0.50))
                .frame(width: 2).padding(.vertical, 8)
        }
    }
}

struct PickupChart: View {
    let city: City

    var body: some View {
        let baseline = city.schoolDemand(staggered: false)
        let scheduled = city.schoolDemand(staggered: true)
        VStack(alignment: .leading, spacing: 5) {
            Text("DEPARTURES / MINUTE").micro(size: 8)
            Chart {
                ForEach(Array(baseline.enumerated()), id: \.offset) { i, value in
                    LineMark(x: .value("Minute", i), y: .value("Vehicles", value), series: .value("Plan", "Baseline"))
                        .foregroundStyle(by: .value("Plan", "Baseline"))
                }
                ForEach(Array(scheduled.enumerated()), id: \.offset) { i, value in
                    LineMark(x: .value("Minute", i), y: .value("Vehicles", value), series: .value("Plan", "Staggered"))
                        .foregroundStyle(by: .value("Plan", "Staggered"))
                }
            }
            .chartForegroundStyleScale(["Baseline": Theme.amber, "Staggered": Theme.violet])
            .chartXAxis { AxisMarks(values: .stride(by: 5)) }
            .chartYAxis { AxisMarks(position: .leading, values: .automatic(desiredCount: 3)) }
            .frame(height: 116)
        }
    }
}

func dataRow(_ label: String, _ value: String, _ tint: Color = Theme.text) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 8) {
        Text(label).font(.system(size: 10)).foregroundStyle(Theme.muted)
        Spacer(minLength: 2)
        Text(value).font(.system(size: 10, weight: .semibold, design: .monospaced))
            .foregroundStyle(tint).multilineTextAlignment(.trailing)
    }
}
