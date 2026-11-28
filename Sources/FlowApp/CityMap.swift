import AppKit
import FlowCore
import SwiftUI

struct Projection: Animatable {
    var lat: Double
    var lon: Double
    var width: Double
    var heading: Double
    var size: CGSize

    typealias AnimatableData = AnimatablePair<AnimatablePair<Double, Double>, AnimatablePair<Double, Double>>
    var animatableData: AnimatableData {
        get { .init(.init(lat, lon), .init(width, heading)) }
        set { lat = newValue.first.first; lon = newValue.first.second; width = newValue.second.first; heading = newValue.second.second }
    }

    func point(_ geo: Geo) -> CGPoint {
        let scale = size.width / max(1, width)
        let east = (geo.lon - lon) * 108_000 * scale
        let north = (geo.lat - lat) * 111_195 * scale
        let angle = heading * .pi / 180
        return CGPoint(x: size.width / 2 + east * cos(angle) - north * sin(angle),
                       y: size.height / 2 - east * sin(angle) - north * cos(angle))
    }
}

struct VectorMap: View {
    @Bindable var store: ConsoleStore
    @State private var panBase: Camera?
    @State private var zoomBase: Double?

    var body: some View {
        GeometryReader { geometry in
            let camera = store.camera
            let p = Projection(lat: camera.target.lat, lon: camera.target.lon, width: camera.width, heading: camera.heading, size: geometry.size)
            VectorDrawing(store: store, projection: p)
                .animation(.easeInOut(duration: 0.55), value: camera.revision)
                .contentShape(Rectangle())
                .gesture(DragGesture(minimumDistance: 4).onChanged { drag in
                    if panBase == nil { panBase = camera }
                    guard let base = panBase else { return }
                    let scale = base.width / max(1, geometry.size.width)
                    let angle = base.heading * .pi / 180
                    let dx = drag.translation.width
                    let dy = drag.translation.height
                    store.camera.target = Geo(base.target.lat + (dy * cos(angle) + dx * sin(angle)) * scale / 111_195,
                                              base.target.lon + (dy * sin(angle) - dx * cos(angle)) * scale / 108_000)
                }.onEnded { _ in panBase = nil })
                .simultaneousGesture(MagnifyGesture().onChanged { value in
                    if zoomBase == nil { zoomBase = camera.width }
                    store.camera.width = min(25_000, max(700, (zoomBase ?? camera.width) / value.magnification))
                }.onEnded { _ in zoomBase = nil })
                .onSpatialTap { point in
                    if let id = MapGraphics.nearest(to: point, city: store.city, project: p.point) { store.selectRoad(id) }
                }
                .accessibilityLabel("Interactive Bangkok corridor schematic")
        }
    }
}

private extension View {
    func onSpatialTap(_ action: @escaping (CGPoint) -> Void) -> some View {
        gesture(SpatialTapGesture().onEnded { action($0.location) })
    }
}

struct MapGraphics {
    static let canal = [
        Geo(13.7539, 100.505), Geo(13.7503, 100.5172), Geo(13.7495, 100.5292), Geo(13.7499, 100.5413),
        Geo(13.7485, 100.5533), Geo(13.7478, 100.5615), Geo(13.7471, 100.5655), Geo(13.7453, 100.5738),
        Geo(13.7435, 100.5830), Geo(13.7438, 100.5918)
    ]
    static let river = [
        Geo(13.7976, 100.5050), Geo(13.7804, 100.4915), Geo(13.7704, 100.4979), Geo(13.7616, 100.4868),
        Geo(13.7510, 100.4870), Geo(13.7397, 100.4924), Geo(13.7323, 100.5062), Geo(13.7237, 100.5144),
        Geo(13.7116, 100.5070), Geo(13.7044, 100.4956), Geo(13.6868, 100.5010)
    ]
    static let parks: [([Geo], String)] = [
        ([Geo(13.7362,100.5363),Geo(13.7320,100.5461),Geo(13.7263,100.5438),Geo(13.7303,100.5343)], "LUMPHINI PARK"),
        ([Geo(13.7338,100.5531),Geo(13.7332,100.5599),Geo(13.7236,100.5580),Geo(13.7251,100.5514)], "BENJAKITTI PARK")
    ]
    static let labels: [(Geo, String, String)] = [
        (Geo(13.763, 100.5370), "RATCHATHEWI", "ราชเทวี"),
        (Geo(13.7588, 100.583), "HUAI KHWANG", "ห้วยขวาง"),
        (Geo(13.7537, 100.5510), "MAKKASAN", "มักกะสัน"),
        (Geo(13.7422, 100.5772), "WATTHANA", "วัฒนา"),
        (Geo(13.7188, 100.5745), "KHLONG TOEI", "คลองเตย"),
        (Geo(13.7352, 100.5322), "PATHUM WAN", "ปทุมวัน"),
        (Geo(13.7454, 100.5342), "SIAM", "สยาม"),
        (Geo(13.7256, 100.5290), "SILOM", "สีลม"),
        (Geo(13.7115, 100.5330), "SATHORN", "สาทร"),
        (Geo(13.7635, 100.5316), "VICTORY MONUMENT", ""),
        (Geo(13.7565, 100.5338), "PHAYA THAI", ""),
        (Geo(13.775, 100.5035), "CHAO PHRAYA", "")
    ]
    static let transit: [[Geo]] = [
        [Geo(13.7465,100.518),Geo(13.7456,100.534),Geo(13.7432,100.5481),Geo(13.7406,100.5554),
         Geo(13.7377,100.5603),Geo(13.7305,100.5696),Geo(13.7242,100.5797),Geo(13.7179,100.5890)],
        [Geo(13.7608,100.5658),Geo(13.7575,100.5655),Geo(13.7489,100.5617),Geo(13.7377,100.5603),
         Geo(13.7234,100.5596),Geo(13.7222,100.5551),Geo(13.7264,100.5448),Geo(13.7293,100.5360)],
        [Geo(13.7567,100.5334),Geo(13.7542,100.5438),Geo(13.7522,100.5560),Geo(13.7491,100.5700),Geo(13.7484,100.5814)]
    ]

    static func nearest(to tap: CGPoint, city: City, project: (Geo) -> CGPoint) -> Int? {
        var best: (id: Int, distance: CGFloat) = (0, 16)
        for road in city.network.roads {
            let a = project(road.position(0, leftOffset: 7))
            let b = project(road.position(road.length, leftOffset: 7))
            let dx = b.x - a.x
            let dy = b.y - a.y
            let length2 = dx * dx + dy * dy
            guard length2 > 0 else { continue }
            let t = max(0, min(1, ((tap.x - a.x) * dx + (tap.y - a.y) * dy) / length2))
            let distance = hypot(tap.x - a.x - dx * t, tap.y - a.y - dy * t)
            if distance < best.distance { best = (road.id, distance) }
        }
        return best.distance < 16 ? best.id : nil
    }

    static func roadColor(_ state: EdgeState) -> Color {
        if state.closed { return Theme.red }
        if state.saturation >= 0.72 || state.queue >= 8 || state.obstructed { return Theme.red }
        if state.saturation >= 0.39 || state.queue >= 3 { return Theme.amber }
        return Theme.mint
    }

    static func polygon(level: Double) -> [Geo] {
        let shape = [(1.00, 0.06), (0.73, 0.59), (0.30, 0.88), (-0.32, 0.77), (-0.93, 0.49),
                     (-1.03, -0.13), (-0.66, -0.68), (-0.20, -0.64), (0.27, -0.94), (0.72, -0.49)]
        return shape.map { x, y in
            Geo(RoadNetwork.floodCenter.lat + y * 0.0068 * level, RoadNetwork.floodCenter.lon + x * 0.009 * level)
        }
    }
}

private struct VectorDrawing: View, @preconcurrency Animatable {
    let store: ConsoleStore
    var projection: Projection
    var animatableData: Projection.AnimatableData {
        get { projection.animatableData }
        set { projection.animatableData = newValue }
    }

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: !store.playback || store.evaluating)) { timeline in
            Canvas { context, size in
                let project = projection.point
                let width = projection.width
                let scale = size.width / width
                let city = store.city
                let layers = store.layers
                func path(_ coordinates: [Geo], close: Bool = false) -> Path {
                    var path = Path()
                    path.addLines(coordinates.map(project))
                    if close { path.closeSubpath() }
                    return path
                }
                func stroke(_ coordinates: [Geo], _ color: Color, _ line: CGFloat, dash: [CGFloat] = []) {
                    context.stroke(path(coordinates), with: .color(color),
                        style: StrokeStyle(lineWidth: line, lineCap: .round, lineJoin: .round, dash: dash))
                }
                func dot(_ point: CGPoint, _ r: CGFloat, _ color: Color, border: Color? = nil) {
                    let p = Path(ellipseIn: CGRect(x: point.x - r, y: point.y - r, width: r * 2, height: r * 2))
                    context.fill(p, with: .color(color))
                    if let border { context.stroke(p, with: .color(border), lineWidth: 1) }
                }
                func label(_ string: String, at point: CGPoint, color: Color, size: CGFloat, weight: Font.Weight = .medium, anchor: UnitPoint = .center) {
                    context.draw(Text(string).font(.system(size: size, weight: weight, design: .monospaced)).foregroundStyle(color), at: point, anchor: anchor)
                }
                context.fill(Path(CGRect(origin: .zero, size: size)), with: .radialGradient(
                    .init(colors: [Color(hex: 0x152733), Color(hex: 0x0C151E)]),
                    center: CGPoint(x: size.width * 0.55, y: size.height * 0.47),
                    startRadius: 25, endRadius: max(size.width, size.height) * 0.74))
                let interval = width > 12_000 ? 0.02 : width > 4_700 ? 0.005 : 0.0025
                let latAnchor = floor(projection.lat / interval) * interval
                let lonAnchor = floor(projection.lon / interval) * interval
                for i in -13...13 {
                    let lat = latAnchor + Double(i) * interval
                    let lon = lonAnchor + Double(i) * interval
                    stroke([Geo(lat, projection.lon - 0.25), Geo(lat, projection.lon + 0.25)], Color(hex: 0x263745).opacity(0.45), 0.55)
                    stroke([Geo(projection.lat - 0.25, lon), Geo(projection.lat + 0.25, lon)], Color(hex: 0x263745).opacity(0.45), 0.55)
                }

                for (polygon, name) in MapGraphics.parks {
                    let p = path(polygon, close: true)
                    context.fill(p, with: .color(Color(hex: 0x1B302F)))
                    context.stroke(p, with: .color(Color(hex: 0x2A4944)), lineWidth: 1)
                    let center = polygon[0].toward(polygon[2], fraction: 0.5)
                    if width < 10_000 { label(name, at: project(center), color: Color(hex: 0x5E8378), size: 8) }
                }
                stroke(MapGraphics.river, Color(hex: 0x1A3A4C), max(5, 245 * scale))
                stroke(MapGraphics.river, Color(hex: 0x193346), max(4, 225 * scale))
                stroke(MapGraphics.canal, Color(hex: 0x1C4053), max(2.5, 48 * scale))
                stroke(MapGraphics.canal, Color(hex: 0x2A5262), 0.75)
                if width < 8_500 { label("SAEN SAEP CANAL", at: project(Geo(13.7479, 100.5445)),
                    color: Color(hex: 0x5B8298), size: 8) }
                for line in MapGraphics.transit {
                    stroke(line, Color(hex: 0x60778D).opacity(0.52), 1.2, dash: [2.5, 4])
                }
                for (point, name, thai) in MapGraphics.labels {
                    label(name, at: project(point), color: Color(hex: 0x728A9F), size: width > 12_000 ? 8 : 10, weight: .semibold)
                    if width < 9_000, !thai.isEmpty {
                        let p = project(point)
                        label(thai, at: CGPoint(x: p.x, y: p.y + 13), color: Color(hex: 0x526B80), size: 9)
                    }
                }
                if width > 12_000 {
                    label("BANGKOK", at: project(Geo(13.755, 100.511)), color: Color(hex: 0x91A8BB), size: 14, weight: .bold)
                }
                if layers.contains(.flood), city.floodLevel > 0 {
                    let flood = MapGraphics.polygon(level: max(0.18, city.floodLevel))
                    let zone = path(flood, close: true)
                    context.fill(zone, with: .color(Theme.blue.opacity(0.18)))
                    context.stroke(zone, with: .color(Theme.blue.opacity(0.86)), style: StrokeStyle(lineWidth: 1.2, dash: [5, 3]))
                    let inner = path(MapGraphics.polygon(level: max(0.10, city.floodLevel * 0.65)), close: true)
                    context.fill(inner, with: .color(Theme.blue.opacity(0.12)))
                    context.stroke(inner, with: .color(Theme.blue.opacity(0.45)), lineWidth: 1)
                }

                for road in city.network.roads where road.id.isMultiple(of: 2) {
                    stroke(road.geometry, Color(hex: 0x2B4050), width > 10_000 ? 5 : 9)
                    stroke(road.geometry, Color(hex: 0x101B23), width > 10_000 ? 3.6 : 7)
                }
                if layers.contains(.traffic) {
                    for road in city.network.roads {
                        let state = city.edges[road.id]
                        let shifted = [road.position(0, leftOffset: width > 10_000 ? 10 : 12), road.position(road.length, leftOffset: width > 10_000 ? 10 : 12)]
                        let color = MapGraphics.roadColor(state)
                        if state.closed || state.queue >= 8 { stroke(shifted, color.opacity(0.18), 7) }
                        stroke(shifted, color.opacity(state.saturation > 0.27 || state.closed ? 0.90 : 0.58),
                            width > 10_000 ? 1.3 : 1.75, dash: state.closed ? [3, 4] : [])
                    }
                }
                if layers.contains(.risk), width < 10_500 {
                    for road in city.network.roads where city.edges[road.id].risk.score >= 28 {
                        let point = project(road.position(road.length * 0.84, leftOffset: 14))
                        let risk = city.edges[road.id].risk.score
                        dot(point, min(18, 5 + risk / 5), Theme.orange.opacity(0.10), border: Theme.orange.opacity(0.32))
                        dot(point, 2.2, Theme.orange.opacity(0.8))
                    }
                }
                if layers.contains(.routes), let mission = city.dispatch, mission.arrived == nil {
                    let vehicle = city.vehicles.first { $0.id == mission.id }
                    let current = vehicle.map { Array($0.route.dropFirst($0.leg)) } ?? mission.baseline
                    if current != mission.baseline {
                        for id in mission.baseline { stroke(city.network.roads[id].geometry, Theme.cyan.opacity(0.38), 1.7, dash: [4, 5]) }
                    }
                    for id in current {
                        let road = city.network.roads[id]
                        let start = vehicle?.edge == id ? road.position(vehicle!.progress) : road.geometry[0]
                        let points = [start, road.geometry.last!]
                        stroke(points, Theme.cyan.opacity(0.16), 11)
                        stroke(points, city.edges[id].closed ? Theme.red : Theme.cyan, 3.3, dash: city.edges[id].closed ? [4, 4] : [])
                    }
                }
                for id in store.floodDetour {
                    let road = city.network.roads[id]
                    stroke(road.geometry, Theme.detour.opacity(0.14), 7)
                    stroke(road.geometry, Theme.detour, 2.5, dash: [5, 4])
                }
                if let selected = store.selectedRoad {
                    let road = city.network.roads[selected]
                    stroke(road.geometry, Theme.cyan.opacity(0.35), 11)
                    stroke(road.geometry, Theme.text, 2.7)
                }
                if layers.contains(.signals), width < 11_500 {
                    for node in city.network.nodes where node.signal {
                        let state = city.signals[node.id]
                        let point = project(node.point)
                        let color = state.priority ? Theme.cyan : state.phase < 0 ? Theme.red : state.phase == 0 ? Theme.mint : Theme.amber
                        if state.priority { dot(point, 10, Theme.cyan.opacity(0.15), border: Theme.cyan.opacity(0.5)) }
                        dot(point, 4, Color(hex: 0x0E1A22), border: Color(hex: 0x466276))
                        dot(point, 1.85, color)
                    }
                }
                if width < 8500 {
                    let major: [(Geo, String)] = [
                        (Geo(13.7601, 100.5634),"RAMA IX RD"),
                        (Geo(13.7510, 100.5565),"PHETCHABURI RD"),
                        (Geo(13.7375, 100.5558),"SUKHUMVIT RD"),
                        (Geo(13.7232, 100.5683),"RAMA IV RD"),
                        (Geo(13.7418, 100.5583),"ASOK MONTRI RD"),
                        (Geo(13.7316, 100.5640),"RATCHADAPHISEK RD")
                    ]
                    for (point, name) in major { label(name, at: project(point), color: Color(hex: 0x9DB0BE), size: 8, weight: .bold) }
                }
                for vehicle in city.vehicles where (layers.contains(.vehicles) && width < 8_200) || (layers.contains(.routes) && vehicle.kind == .ambulance) {
                    guard let geo = store.visualPosition(vehicle, at: timeline.date) else { continue }
                    let point = project(geo)
                    switch vehicle.kind {
                    case .ambulance:
                        dot(point, 13, Theme.cyan.opacity(0.17), border: Theme.cyan.opacity(0.43))
                        dot(point, 7, Theme.cyan, border: Theme.text)
                        context.draw(Text(Image(systemName: "plus")).font(.system(size: 8, weight: .bold)).foregroundStyle(Theme.background), at: point)
                    case .bus: dot(point, 2.3, Theme.blue)
                    case .motorcycle: dot(point, 1.25, Theme.amber.opacity(0.93))
                    case .car: dot(point, 1.35, Color(hex: 0xD1E4EA).opacity(0.69))
                    }
                }
                if layers.contains(.sites), width < 11_500 {
                    for id in RoadNetwork.hospitals + [RoadNetwork.school] + (city.strategy.dispersePickup ? [RoadNetwork.pickupAnnex] : []) {
                        let node = city.network.nodes[id]
                        let hospital = RoadNetwork.hospitals.contains(id)
                        let color = hospital ? Theme.cyan : Theme.violet
                        let p = project(node.point)
                        dot(p, 9, Color(hex: 0x11212C), border: color.opacity(0.75))
                        context.draw(Text(Image(systemName: hospital ? "plus" : "graduationcap.fill")).font(.system(size: 8, weight: .bold)).foregroundStyle(color), at: p)
                        label(node.name, at: CGPoint(x: p.x + 13, y: p.y - 0.5), color: color, size: 9, weight: .bold, anchor: .leading)
                    }
                }
            }
        }
    }
}
