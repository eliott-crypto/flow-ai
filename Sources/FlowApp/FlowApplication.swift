import AppKit
import Combine
import FlowCore
import SwiftUI

@main struct FlowApplication: App {
    @State private var store = ConsoleStore()

    var body: some Scene {
        Window("FLOW Bangkok", id: "flow") {
            ConsoleView(store: store)
                .frame(minWidth: 1080, minHeight: 690)
                .preferredColorScheme(.dark)
                .task {
                    if let output = BuildVerification.outputDirectory { await BuildVerification.run(store, output: output) }
                }
                .onAppear {
                    NSApp.setActivationPolicy(.regular)
                    NSApp.activate(ignoringOtherApps: true)
                }
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1440, height: 900)
        .commands {
            CommandMenu("Simulation") {
                Button(store.playback ? "Pause" : "Play") { store.togglePlayback() }
                    .keyboardShortcut(.space, modifiers: [])
                Button("Reset city") { store.reset() }.keyboardShortcut("r", modifiers: [.command, .shift])
                Button("Start scenario demo") { store.startDemo() }.keyboardShortcut("d", modifiers: [.command, .shift])
                Button("Presentation mode") { store.presentation.toggle() }.keyboardShortcut("p", modifiers: [.command, .shift])
                Button("Map and playback settings") { store.sheet = .settings }.keyboardShortcut(",", modifiers: [.command])
            }
        }
    }
}

struct ConsoleView: View {
    @Bindable var store: ConsoleStore
    private let timer = Timer.publish(every: 0.065, on: .main, in: .common).autoconnect()

    var body: some View {
        GeometryReader { geometry in
            let narrow = geometry.size.width < 1260
            VStack(spacing: 0) {
                TopBar(store: store, narrow: narrow)
                Hairline()
                HStack(spacing: 0) {
                    if !store.presentation {
                        Sidebar(store: store)
                            .frame(width: narrow ? 151 : 184)
                        Rectangle().fill(Theme.border).frame(width: 1)
                    }
                    MapStage(store: store)
                    Rectangle().fill(Theme.border).frame(width: 1)
                    IntelligencePanel(store: store)
                        .frame(width: narrow ? 300 : 333)
                }
                Hairline()
                TimelineBar(store: store, narrow: narrow)
            }
        }
        .foregroundStyle(Theme.text)
        .background(Theme.background)
        .onReceive(timer) { store.pulse($0) }
        .sheet(item: $store.sheet) { sheet in
            switch sheet {
            case .settings: SettingsPanel(store: store)
            case .comparison: ComparisonPanel(store: store)
            case .camera:
                if let camera = store.selectedCamera { CameraSheet(store: store, camera: camera).id(camera.id) }
            }
        }
    }
}

private struct TopBar: View {
    @Bindable var store: ConsoleStore
    let narrow: Bool

    var body: some View {
        HStack(spacing: 14) {
            HStack(spacing: 10) {
                BrandGlyph()
                Text("FLOW").font(.system(size: 24, weight: .black, design: .default)).tracking(2.4)
            }
            Rectangle().fill(Theme.border).frame(width: 1, height: 25)
            HStack(spacing: 8) {
                Image(systemName: "location").font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.cyan)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Bangkok, Thailand").font(.system(size: 13, weight: .semibold))
                    Text("URBAN MOBILITY CONTROL").micro(Theme.subtle, size: 8)
                }
            }
            if !narrow {
                Spacer(minLength: 10)
                StatusTag(title: store.basemap.isApple ? "APPLE · \(store.appleStatus.uppercased())" : "OFFLINE BASEMAP", color: Theme.blue)
                StatusTag(title: "SIMULATED", color: Theme.mint)
            }
            Spacer(minLength: 8)
            HStack(spacing: 6) {
                Image(systemName: "clock").font(.system(size: 11)).foregroundStyle(Theme.muted)
                Text(store.clock).font(.system(size: 16, weight: .semibold, design: .monospaced)).monospacedDigit()
                Text("ICT").micro(Theme.cyan, size: 8)
            }
            Rectangle().fill(Theme.border).frame(width: 1, height: 25)
            IconControl(icon: store.playback ? "pause.fill" : "play.fill", help: store.playback ? "Pause simulation" : "Play simulation", active: store.playback) {
                store.togglePlayback()
            }
            if store.demo == nil {
                Button { store.startDemo() } label: { Label("Start scenario demo", systemImage: "play.rectangle") }
                    .buttonStyle(ConsoleButton(prominent: true))
                    .accessibilityIdentifier("start-scenario")
            } else {
                Menu {
                    Button(store.playback ? "Pause demo" : "Resume demo") { store.togglePlayback() }.disabled(store.demo?.finished == true)
                    Button("Skip to next act") { store.nextAct() }.disabled(store.demo?.finished == true || store.evaluating)
                    Button("Restart demo") { store.startDemo() }
                    Button("Manual mode") { store.manual() }
                    Button(store.presentation ? "Exit presentation mode" : "Presentation mode") { store.presentation.toggle() }
                } label: {
                    Label("Scenario demo", systemImage: "play.rectangle")
                        .font(.system(size: 12, weight: .semibold))
                }
                .menuStyle(.borderlessButton).fixedSize()
            }
            IconControl(icon: "gearshape", help: "Settings") { store.sheet = .settings }
        }
        .padding(.leading, 80)
        .padding(.trailing, 17)
        .frame(height: 61)
        .background(Theme.surface)
    }
}

private struct Sidebar: View {
    @Bindable var store: ConsoleStore

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("WORKSPACE").micro().padding(.horizontal, 16).padding(.top, 22).padding(.bottom, 12)
            ForEach(Module.allCases) { module in
                if module == .lab {
                    Hairline().padding(.horizontal, 14).padding(.top, 14).padding(.bottom, 12)
                    Text("OPERATIONS").micro().padding(.horizontal, 16).padding(.bottom, 8)
                }
                let active = store.module == module
                Button { store.select(module) } label: {
                    HStack(spacing: 10) {
                        Image(systemName: module.icon)
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(active ? Theme.cyan : Theme.muted)
                            .frame(width: 18)
                        Text(module.rawValue).font(.system(size: 12.5, weight: active ? .semibold : .medium))
                            .foregroundStyle(active ? Theme.text : Theme.muted)
                        Spacer(minLength: 0)
                        if let topic = module.topic, store.events.contains(where: { $0.topic == topic && $0.severity != .resolved }) {
                            Circle().fill(topic.color).frame(width: 5, height: 5)
                        }
                    }
                    .padding(.horizontal, 10)
                    .frame(height: 36)
                    .background(active ? Theme.cyan.opacity(0.10) : Color.clear, in: RoundedRectangle(cornerRadius: 6))
                    .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(active ? Theme.cyan.opacity(0.25) : .clear))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.horizontal, 9)
                .padding(.bottom, 3)
                .accessibilityIdentifier("module-\(module.rawValue)")
            }
            Spacer()
            VStack(alignment: .leading, spacing: 8) {
                Label("Model boundary", systemImage: "square.dashed").font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Theme.muted)
                Text(store.city.network.isMetro ? "Greater Bangkok" : "Asok corridor").font(.system(size: 13, weight: .semibold))
                Text("\(store.city.network.nodes.count) junctions / \(store.city.network.roads.count) links").micro(Theme.subtle, size: 8)
            }
            .padding(11).frame(maxWidth: .infinity, alignment: .leading)
            .panelSurface(Theme.background)
            .padding(12)
        }
        .background(Theme.surface)
    }
}

private struct MapStage: View {
    @Bindable var store: ConsoleStore

    var body: some View {
        ZStack(alignment: .topLeading) {
            if store.basemap.isApple {
                AppleCityMap(store: store, revision: store.camera.revision, time: store.city.time, mode: store.basemap,
                             layers: store.layers, selected: store.selectedRoad, traffic: store.providerTraffic)
            }
            if !store.basemap.isApple || store.appleStatus != "Available" {
                VectorMap(store: store)
            }
            VStack(alignment: .leading, spacing: 11) {
                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 6) {
                            Image(systemName: "scope").font(.system(size: 10, weight: .semibold))
                            Text("BANGKOK DIGITAL TWIN").micro(Theme.cyan)
                        }.foregroundStyle(Theme.cyan)
                        Text(store.camera.width < 12_000 && store.demo != nil ? "Scenario area" : "Bangkok Metro").font(.system(size: 27, weight: .bold)).tracking(-0.7)
                        Text(store.selectedDistrict.map { RoadNetwork.districts[$0].name } ?? "Traffic and district issues").font(.system(size: 11)).foregroundStyle(Theme.muted)
                    }
                    .padding(.horizontal, 13).padding(.vertical, 10)
                    .background(Theme.background.opacity(0.84), in: RoundedRectangle(cornerRadius: 7))
                    Spacer()
                    VStack(alignment: .trailing, spacing: 7) {
                        HStack(spacing: 7) {
                            Button { store.select(.cameras) } label: { Label("Cameras", systemImage: "video") }
                                .buttonStyle(ConsoleButton(compact: true))
                            Button { store.showLayers.toggle() } label: { Label("Layers", systemImage: "square.3.layers.3d") }
                                .buttonStyle(ConsoleButton(compact: true))
                                .popover(isPresented: $store.showLayers, arrowEdge: .top) { LayerPanel(store: store) }
                        }
                        StatusTag(title: store.demo != nil ? "SCENARIO DEMO" : "MANUAL SCENARIO", color: Theme.blue, dot: false)
                    }
                }
                NetworkStrip(store: store)
                if let act = store.activeAct {
                    DemoBanner(store: store, act: act)
                }
                Spacer(minLength: 3)
                HStack(alignment: .bottom) {
                    VStack(alignment: .leading, spacing: 8) {
                        MapLegend(detour: !store.floodDetour.isEmpty)
                        HStack(spacing: 6) {
                            Text(store.basemap.isApple && store.appleStatus == "Available" ? store.basemap.rawValue : "Offline road map")
                            if store.city.network.isMetro {
                                Text("·")
                                Link("© OpenStreetMap contributors", destination: URL(string: "https://www.openstreetmap.org/copyright")!)
                                    .foregroundStyle(Theme.text)
                            } else {
                                Text("· Asok schematic")
                            }
                        }
                        .font(.system(size: 9, weight: .medium)).foregroundStyle(Theme.muted)
                        .padding(.horizontal, 7).padding(.vertical, 4).background(Theme.background.opacity(0.88), in: RoundedRectangle(cornerRadius: 4))
                    }
                    Spacer()
                    VStack(spacing: 2) {
                        IconControl(icon: "plus", help: "Zoom in") { store.zoom(0.72) }
                        Hairline()
                        IconControl(icon: "minus", help: "Zoom out") { store.zoom(1.37) }
                        Hairline()
                        IconControl(icon: "scope", help: "Return to Asok corridor") { store.corridorView() }
                        Hairline()
                        IconControl(icon: "globe.asia.australia", help: "Return to Bangkok") { store.cityView() }
                    }
                    .padding(3).frame(width: 38).panelSurface(Theme.background.opacity(0.92), radius: 6)
                }
                .padding(.bottom, store.basemap.isApple && store.appleStatus == "Available" ? 16 : 0)
            }
            .padding(15)
        }
        .clipped()
        .background(Theme.background)
    }
}

private struct LayerPanel: View {
    @Bindable var store: ConsoleStore

    var body: some View {
        VStack(alignment: .leading, spacing: 11) {
            Text("Map layers").font(.system(size: 16, weight: .bold))
            ForEach(MapLayer.allCases) { layer in
                Toggle(isOn: Binding(get: { store.layers.contains(layer) }, set: { value in
                    if value { store.layers.insert(layer) } else { store.layers.remove(layer) }
                })) {
                    Label { Text(layer.rawValue) } icon: { Circle().fill(layer.color).frame(width: 7, height: 7) }
                }.toggleStyle(.checkbox)
            }
            Hairline()
            Picker("Basemap", selection: $store.basemap) {
                ForEach(Basemap.allCases) { mode in Text(mode.rawValue).tag(mode) }
            }
            .onChange(of: store.basemap) { _, _ in store.savePreferences() }
        }
        .padding(16).frame(width: 238)
    }
}

private struct NetworkStrip: View {
    let store: ConsoleStore

    var body: some View {
        let m = store.city.metrics
        HStack(spacing: 0) {
            metric("ON NETWORK", "\(m.active)", "vehicles", "point.3.connected.trianglepath.dotted", Theme.cyan, store.history.map { Double($0.active) })
            metric("MEAN DELAY", String(format: "%.1f", m.averageDelay), "sec / trip", "clock", Theme.amber, store.history.map(\.averageDelay))
            metric("THROUGHPUT", "\(m.throughput)", "trips / min", "arrow.right.arrow.left", Theme.mint, store.history.map { Double($0.throughput) })
            metric("ROAD ACCESS", "\(m.accessibleRoads)/\(store.city.network.roads.count)", "links open", "arrow.triangle.turn.up.right.diamond", Theme.blue, store.history.map { Double($0.accessibleRoads) })
        }
        .panelSurface(Theme.background.opacity(0.91))
    }

    private func metric(_ title: String, _ value: String, _ unit: String, _ icon: String, _ tint: Color, _ trend: [Double]) -> some View {
        HStack(alignment: .bottom, spacing: 5) {
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 5) {
                    Image(systemName: icon).font(.system(size: 10, weight: .semibold)).foregroundStyle(tint)
                    Text(title).micro(Theme.muted, size: 8).lineLimit(1)
                }
                Text(value).font(.system(size: 23, weight: .semibold, design: .monospaced)).lineLimit(1).minimumScaleFactor(0.65)
                Text(unit).font(.system(size: 9)).foregroundStyle(Theme.muted).lineLimit(1)
            }
            Spacer(minLength: 0)
            Sparkline(values: Array(trend.suffix(24)), tint: tint).frame(maxWidth: 38).frame(height: 22).padding(.bottom, 2)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 10).padding(.vertical, 9)
        .overlay(alignment: .trailing) {
            if title != "ROAD ACCESS" { Rectangle().fill(Theme.border).frame(width: 1).padding(.vertical, 9) }
        }
    }
}

private struct MapLegend: View {
    let detour: Bool
    var body: some View {
        HStack(spacing: 10) {
            legend("Free", Theme.mint)
            legend("Busy", Theme.amber)
            legend("Severe", Theme.red)
            legend("Flood", Theme.blue)
            legend("Priority", Theme.cyan)
            if detour { legend("Detour", Theme.detour) }
        }
        .padding(.horizontal, 9).padding(.vertical, 7)
        .panelSurface(Theme.background.opacity(0.90), radius: 6)
    }

    private func legend(_ name: String, _ tint: Color) -> some View {
        HStack(spacing: 4) {
            Capsule().fill(tint).frame(width: 9, height: 2)
            Text(name).font(.system(size: 9, weight: .medium)).foregroundStyle(Theme.muted)
        }
    }
}

private struct DemoBanner: View {
    let store: ConsoleStore
    let act: DemoAct

    var body: some View {
        HStack(spacing: 10) {
            Text(String(format: "%02d/%02d", act.rawValue + 1, DemoAct.allCases.count))
                .micro(Theme.cyan).padding(7).background(Theme.cyan.opacity(0.11), in: RoundedRectangle(cornerRadius: 4))
            VStack(alignment: .leading, spacing: 3) {
                Text(act.title).font(.system(size: 13, weight: .semibold))
                Text(act.narration).font(.system(size: 11)).foregroundStyle(Theme.muted).lineLimit(2)
            }
            Spacer(minLength: 2)
            if act == .optimise && store.demo?.awaitingDecision == true {
                if store.evaluating {
                    ProgressView().controlSize(.small).padding(.trailing, 3)
                    Text("Testing plans").micro(Theme.cyan)
                } else {
                    Button { store.runTrials(apply: true) } label: {
                        Label("Optimise city", systemImage: "waveform.path")
                    }.buttonStyle(ConsoleButton(prominent: true))
                }
            } else if act != .results {
                IconControl(icon: "forward.end", help: "Skip to next act") { store.nextAct() }
            } else if store.comparison != nil {
                Button("Results") { store.sheet = .comparison }.buttonStyle(ConsoleButton(compact: true))
            }
        }
        .padding(8).panelSurface(Theme.background.opacity(0.94))
    }
}

private struct TimelineBar: View {
    @Bindable var store: ConsoleStore
    let narrow: Bool

    var body: some View {
        HStack(spacing: narrow ? 12 : 17) {
            VStack(alignment: .leading, spacing: 7) {
                Text("SIMULATION CLOCK").micro()
                HStack(spacing: 6) {
                    IconControl(icon: store.playback ? "pause.fill" : "play.fill", help: store.playback ? "Pause" : "Play", active: true) {
                        store.togglePlayback()
                    }
                    .panelSurface(Theme.raised, radius: 5)
                    IconControl(icon: "arrow.counterclockwise", help: "Reset city") { store.reset() }
                    .panelSurface(Theme.raised, radius: 5)
                    ForEach([1, 5, 10, 30], id: \.self) { speed in
                        Button("\(speed)×") { store.speed = speed }
                            .font(.system(size: 11, weight: .semibold, design: .monospaced))
                            .foregroundStyle(store.speed == speed ? Theme.cyan : Theme.muted)
                            .frame(width: 28, height: 23)
                            .background(store.speed == speed ? Theme.cyan.opacity(0.10) : .clear, in: RoundedRectangle(cornerRadius: 4))
                            .buttonStyle(.plain)
                    }
                }
            }
            Rectangle().fill(Theme.border).frame(width: 1, height: 46)
            TimeTrack(store: store)
            Rectangle().fill(Theme.border).frame(width: 1, height: 46)
            VStack(alignment: .trailing, spacing: 7) {
                HStack(spacing: 8) {
                    if store.evaluating {
                        ProgressView().controlSize(.small)
                        Text("Evaluating plans").font(.system(size: 11)).foregroundStyle(Theme.muted)
                    } else if store.demo?.awaitingDecision == true {
                        Text("Decision checkpoint").micro(Theme.cyan, size: 9)
                    } else {
                        Button {
                            if store.comparison != nil { store.sheet = .comparison } else { store.runTrials(apply: false) }
                        } label: { Label("Compare plans", systemImage: "chart.bar.xaxis") }
                            .buttonStyle(ConsoleButton(compact: true))
                    }
                    IconControl(icon: store.presentation ? "rectangle.compress.vertical" : "rectangle.expand.vertical",
                                help: store.presentation ? "Exit presentation mode" : "Presentation mode", active: store.presentation) {
                        store.presentation.toggle()
                    }
                }
                if let notice = store.notice {
                    Text(notice).font(.system(size: 9)).foregroundStyle(Theme.muted).lineLimit(1).frame(maxWidth: 210, alignment: .trailing)
                } else {
                    Text("SEED \(store.city.seed)").micro(Theme.subtle, size: 9)
                }
            }
        }
        .padding(.horizontal, 17).frame(height: 83)
        .background(Theme.surface)
    }
}

private struct TimeTrack: View {
    let store: ConsoleStore

    var body: some View {
        let time = store.city.time
        let horizon = store.demo == nil ? max(1200, ((time / 600) + 1) * 600) : DemoAct.results.startsAt
        VStack(alignment: .leading, spacing: 7) {
            HStack {
                Text("SCENARIO TIMELINE").micro()
                Spacer()
                Text("+\(duration(Double(time)))").micro(Theme.cyan, size: 9)
            }
            GeometryReader { geo in
                let w = geo.size.width
                let progress = min(1, Double(time) / Double(horizon))
                ZStack(alignment: .leading) {
                    Capsule().fill(Theme.border).frame(height: 3)
                    Capsule().fill(Theme.cyan.opacity(0.76)).frame(width: max(3, w * progress), height: 3)
                    if store.demo != nil {
                        ForEach(DemoAct.allCases, id: \.rawValue) { act in
                            circle(time: act.startsAt, horizon: horizon, w: w, name: act.title, past: time >= act.startsAt)
                        }
                    } else {
                        ForEach(store.markers.keys.sorted(), id: \.self) { stamp in
                            circle(time: stamp, horizon: horizon, w: w, name: store.markers[stamp] ?? "", past: true)
                        }
                    }
                    Circle().fill(Theme.cyan).frame(width: 7, height: 7).offset(x: (w - 7) * progress)
                }
                .frame(height: 10)
            }.frame(height: 10)
            HStack {
                ForEach(0..<5) { index in
                    if index > 0 { Spacer() }
                    Text(String(ConsoleStore.clock(index * horizon / 4).prefix(5))).micro(Theme.subtle, size: 9)
                }
            }
        }
        .frame(maxWidth: .infinity)
    }

    private func circle(time: Int, horizon: Int, w: CGFloat, name: String, past: Bool) -> some View {
        Circle().fill(past ? Theme.cyan : Theme.raised)
            .overlay(Circle().strokeBorder(past ? Theme.text.opacity(0.4) : Theme.subtle))
            .frame(width: 7, height: 7)
            .offset(x: (w - 7) * min(1, Double(time) / Double(horizon)))
            .help(name)
    }
}
