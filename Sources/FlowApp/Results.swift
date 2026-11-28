import Charts
import FlowCore
import SwiftUI

struct SettingsPanel: View {
    @Bindable var store: ConsoleStore

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    Text("DISPLAY & PLAYBACK").micro(Theme.cyan)
                    Text("Settings").font(.system(size: 24, weight: .bold))
                }
                Spacer()
                IconControl(icon: "xmark", help: "Close settings") { store.sheet = nil }
            }
            Hairline()
            Picker("Basemap", selection: $store.basemap) {
                ForEach(Basemap.allCases) { mode in Text(mode.rawValue).tag(mode) }
            }
            Toggle("Show Apple provider traffic", isOn: $store.providerTraffic)
            if store.basemap.isApple {
                Text("Traffic is available on supported Apple map styles. The source is separate from model traffic.")
                    .font(.system(size: 11)).foregroundStyle(Theme.muted)
                Slider(value: camera(\.heading), in: 0...359) { Text("Rotation") }
                Slider(value: camera(\.pitch), in: 0...65) { Text("Pitch") }
            } else {
                Slider(value: camera(\.heading), in: 0...359) { Text("Rotation") }
            }
            Picker("Playback", selection: $store.speed) {
                ForEach([1, 5, 10, 30], id: \.self) { Text("\($0)×").tag($0) }
            }.pickerStyle(.segmented)
            Toggle("Presentation mode", isOn: $store.presentation)
            Hairline()
            Text("Apple map availability depends on the device and connection. The offline schematic uses approximate road links and landmarks.")
                .font(.system(size: 11)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
        }
        .padding(22).frame(width: 410)
        .background(Theme.surface)
        .onChange(of: store.basemap) { _, _ in store.savePreferences() }
        .onChange(of: store.providerTraffic) { _, _ in store.savePreferences() }
    }

    private func camera(_ key: WritableKeyPath<Camera, Double>) -> Binding<Double> {
        Binding(get: { store.camera[keyPath: key] }, set: {
            store.camera[keyPath: key] = $0
            store.camera.revision += 1
        })
    }
}

struct ComparisonPanel: View {
    @Bindable var store: ConsoleStore
    @State private var evidence = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            Hairline()
            if let result = store.comparison {
                ScrollView {
                    if evidence {
                        details(result)
                    } else {
                        results(result)
                    }
                }
                Hairline()
                footer(result)
            } else {
                Text("Run a comparison in Simulation Lab.").padding(24)
            }
        }
        .frame(width: 760, height: 665)
        .background(Theme.background)
    }

    private var header: some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 5) {
                Label("SIMULATION LAB", systemImage: "chart.bar.xaxis").micro(Theme.cyan)
                Text(evidence ? "Trial evidence" : "Baseline vs. FLOW").font(.system(size: 26, weight: .bold)).tracking(-0.45)
                if let result = store.comparison {
                    Text("Snapshot \(ConsoleStore.clock(result.started)) ICT · \(result.horizon / 60)-minute horizon · Seed \(result.seed)")
                        .font(.system(size: 12)).foregroundStyle(Theme.muted)
                }
            }
            Spacer()
            StatusTag(title: "SIMULATED RESULTS", color: Theme.mint)
            IconControl(icon: "xmark", help: "Close comparison") { store.sheet = nil }
        }.padding(17).background(Theme.surface)
    }

    private func results(_ result: Comparison) -> some View {
        let a = result.baseline
        let b = result.best
        return VStack(alignment: .leading, spacing: 13) {
            VStack(alignment: .leading, spacing: 7) {
                SectionCaption(title: "SELECTED PLAN")
                Text(b.name).font(.system(size: 19, weight: .semibold))
                Text(result.explanation).font(.system(size: 12)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                if b.name != "Baseline" {
                    let actions = b.strategy.actions.filter { !a.strategy.actions.contains($0) }
                    Text(actions.joined(separator: " · ")).font(.system(size: 11)).foregroundStyle(Theme.cyan)
                }
            }.padding(13).frame(maxWidth: .infinity, alignment: .leading).panelSurface(Theme.surface)
            HStack(alignment: .top, spacing: 11) {
                VStack(alignment: .leading, spacing: 0) {
                    HStack {
                        Text("MEASURE").micro()
                        Spacer()
                        Text("BASELINE").micro(Theme.amber, size: 8).frame(width: 66, alignment: .trailing)
                        Text("SELECTED").micro(Theme.cyan, size: 8).frame(width: 66, alignment: .trailing)
                        Text("CHANGE").micro(Theme.muted, size: 8).frame(width: 61, alignment: .trailing)
                    }.padding(.horizontal, 9).padding(.vertical, 9)
                    measure("Ambulance travel", a.emergencySeconds, b.emergencySeconds, lower: true) { duration($0) }
                    measure("Mean delay / trip", a.meanDelay, b.meanDelay, lower: true) { number($0, "s") }
                    measure("Vehicle-hours lost", a.hoursLost, b.hoursLost, lower: true) { number($0, "h") }
                    measure("Trip completions", Double(a.completed), Double(b.completed), lower: false) { integer($0) }
                    measure("Completion rate", a.completionRate * 100, b.completionRate * 100, lower: false) { number($0, "%") }
                    measure("Mean queue / link", a.queue, b.queue, lower: true) { number($0) }
                    measure("Motorcycle exposure", a.risk, b.risk, lower: true) { integer($0) }
                    measure("Reachable OD pairs", Double(a.accessibleRoutes), Double(b.accessibleRoutes), lower: false) { integer($0) }
                    measure("Pickup queue exposure", a.pickupExposure, b.pickupExposure, lower: true) { number($0) }
                }.panelSurface(Theme.surface)
                VStack(alignment: .leading, spacing: 8) {
                    SectionCaption(title: "TRIPS IN HORIZON")
                    Chart {
                        BarMark(x: .value("Plan", "Baseline"), y: .value("Trips", a.completed))
                            .foregroundStyle(by: .value("Status", "Completed"))
                        BarMark(x: .value("Plan", "Baseline"), y: .value("Trips", a.active))
                            .foregroundStyle(by: .value("Status", "Incomplete"))
                        BarMark(x: .value("Plan", "Selected"), y: .value("Trips", b.completed))
                            .foregroundStyle(by: .value("Status", "Completed"))
                        BarMark(x: .value("Plan", "Selected"), y: .value("Trips", b.active))
                            .foregroundStyle(by: .value("Status", "Incomplete"))
                    }
                    .chartForegroundStyleScale(["Completed": Theme.cyan, "Incomplete": Theme.subtle])
                    .chartYAxis { AxisMarks(position: .leading, values: .automatic(desiredCount: 4)) }
                    .frame(height: 136)
                    Text("Includes in-flight trips, entry queues and the unreleased pickup cohort.")
                        .font(.system(size: 10)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                    if a.pickupArrivalsByMinute.contains(where: { $0 > 0 }) || b.pickupArrivalsByMinute.contains(where: { $0 > 0 }) {
                        Hairline()
                        SectionCaption(title: "SCHOOL ARRIVALS / MIN")
                        Chart {
                            ForEach(Array(a.pickupArrivalsByMinute.enumerated()), id: \.offset) { minute, count in
                                LineMark(x: .value("Minute", minute + 1), y: .value("Arrivals", count), series: .value("Plan", "Baseline"))
                                    .foregroundStyle(by: .value("Plan", "Baseline"))
                            }
                            ForEach(Array(b.pickupArrivalsByMinute.enumerated()), id: \.offset) { minute, count in
                                LineMark(x: .value("Minute", minute + 1), y: .value("Arrivals", count), series: .value("Plan", "Selected"))
                                    .foregroundStyle(by: .value("Plan", "Selected"))
                            }
                        }
                        .chartForegroundStyleScale(["Baseline": Theme.amber, "Selected": Theme.cyan])
                        .chartYAxis { AxisMarks(position: .leading, values: .automatic(desiredCount: 3)) }
                        .frame(height: 76)
                    }
                }.padding(11).frame(width: 211).panelSurface(Theme.surface)
            }
        }
        .padding(16)
    }

    private func details(_ result: Comparison) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 7) {
                SectionCaption(title: "SHARED STARTING CONDITIONS")
                Text("Each candidate starts from the same seeded snapshot with the same moving vehicles, in-flight ambulance, rainfall, closures and background departure sequence. Pickup departure times and destinations may change as part of the intervention.")
                    .font(.system(size: 12)).foregroundStyle(Theme.muted)
                Text("Delay includes time lost while driving or awaiting network entry, including incomplete trips. Completion rate uses a common cohort. Motorcycle exposure is the time integral of the model score weighted by motorcycle count.")
                    .font(.system(size: 12)).foregroundStyle(Theme.muted)
                Text("The objective weighs ambulance time, mean delay, completion, queue spillback, motorcycle exposure, pickup queues and reachable paths. Plans that regress protected outcomes are rejected before ranking.")
                    .font(.system(size: 12)).foregroundStyle(Theme.muted)
            }.padding(12).panelSurface(Theme.surface)
            ForEach(result.candidates) { candidate in
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text(candidate.name).font(.system(size: 13, weight: .semibold))
                        Spacer()
                        if candidate.name == result.best.name { StatusTag(title: "SELECTED", color: Theme.cyan, dot: false) }
                        if !candidate.eligible { StatusTag(title: "REJECTED", color: Theme.red, dot: false) }
                        Text(String(format: "%.1f", candidate.score)).micro()
                    }
                    let emergency = candidate.emergencySeconds.map { " · ambulance \(duration($0))" } ?? ""
                    Text("\(candidate.completed)/\(candidate.departures) completed · \(number(candidate.meanDelay, "s")) delay/trip · \(candidate.accessibleRoutes) reachable pairs\(emergency)")
                        .font(.system(size: 11)).foregroundStyle(Theme.muted)
                    if let reason = candidate.reason { Text(reason).font(.system(size: 10)).foregroundStyle(Theme.red) }
                }.padding(11).panelSurface(Theme.surface)
            }
        }.padding(16)
    }

    private func measure(_ name: String, _ a: Double?, _ b: Double?, lower: Bool, format: (Double?) -> String) -> some View {
        let change = a.flatMap { old in b.map { new in (new - old) / max(0.00001, abs(old)) * 100 } }
        let text = change.flatMap { value in abs(a ?? 0) > 0.00001 ? String(format: "%+.1f%%", value) : nil } ?? "—"
        let color = change.map { abs($0) < 0.05 || abs(a ?? 0) < 0.00001 ? Theme.muted : (($0 < 0) == lower ? Theme.mint : Theme.red) } ?? Theme.muted
        return VStack(spacing: 0) {
            Hairline()
            HStack(spacing: 6) {
                Text(name).font(.system(size: 11)).fixedSize(horizontal: true, vertical: false)
                Spacer(minLength: 0)
                Text(format(a)).micro(Theme.text, size: 9).frame(width: 66, alignment: .trailing)
                Text(format(b)).micro(Theme.text, size: 9).frame(width: 66, alignment: .trailing)
                Text(text).micro(color, size: 9).frame(width: 61, alignment: .trailing)
            }.padding(.horizontal, 9).padding(.vertical, 8)
        }
    }

    private func footer(_ result: Comparison) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            if store.demo?.finished == true && !evidence {
                Text(DemoAct.results.narration)
                    .font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.cyan)
            }
            HStack(spacing: 9) {
                Button(evidence ? "Back to results" : "Inspect the evidence") {
                    evidence.toggle()
                }.buttonStyle(ConsoleButton(compact: true))
                Spacer()
                Button("Export CSV") { store.export(json: false) }.buttonStyle(ConsoleButton(compact: true))
                Button("Export JSON") { store.export(json: true) }.buttonStyle(ConsoleButton(compact: true))
                if store.demo == nil && result.best.name != "Baseline" && result.best.strategy != store.city.strategy {
                    Button("Apply selected plan") { store.applyComparison() }
                        .buttonStyle(ConsoleButton(prominent: true, compact: true))
                }
            }
        }.padding(14).background(Theme.surface)
    }

    private func integer(_ value: Double?) -> String { value.map { "\(Int($0.rounded()))" } ?? "—" }
    private func number(_ value: Double?, _ unit: String = "") -> String {
        value.map { String(format: "%.1f%@", $0, unit.isEmpty ? "" : " \(unit)") } ?? "—"
    }
}
