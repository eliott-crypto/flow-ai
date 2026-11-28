import AppKit
import FlowCore
import MapKit
import SwiftUI

extension Geo {
    var coordinate: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: lat, longitude: lon) }
}

struct AppleCityMap: NSViewRepresentable {
    let store: ConsoleStore
    let revision: Int
    let time: Int
    let mode: Basemap
    let layers: Set<MapLayer>
    let selected: Int?
    let traffic: Bool

    func makeCoordinator() -> Coordinator { Coordinator(store: store) }

    func makeNSView(context: Context) -> MKMapView {
        let map = MKMapView()
        map.delegate = context.coordinator
        map.appearance = NSAppearance(named: .darkAqua)
        map.showsCompass = false
        map.showsScale = false
        map.isPitchEnabled = true
        map.isRotateEnabled = true
        map.addOverlay(context.coordinator.overlay, level: .aboveLabels)
        let tap = NSClickGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.clicked(_:)))
        map.addGestureRecognizer(tap)
        context.coordinator.beginAvailabilityCheck()
        return map
    }

    static func dismantleNSView(_ map: MKMapView, coordinator: Coordinator) {
        coordinator.availability?.cancel()
        map.delegate = nil
    }

    func updateNSView(_ map: MKMapView, context: Context) {
        let controller = context.coordinator
        if controller.mode != mode {
            controller.mode = mode
            let points = MKPointOfInterestFilter(including: [.hospital, .school, .park, .publicTransport, .police, .fireStation])
            switch mode {
            case .standard, .vector:
                let config = MKStandardMapConfiguration(elevationStyle: .realistic, emphasisStyle: .muted)
                config.pointOfInterestFilter = points
                map.preferredConfiguration = config
            case .hybrid:
                let config = MKHybridMapConfiguration(elevationStyle: .realistic)
                config.pointOfInterestFilter = points
                map.preferredConfiguration = config
            case .satellite:
                map.preferredConfiguration = MKImageryMapConfiguration(elevationStyle: .realistic)
            }
        }
        map.showsTraffic = traffic && mode != .satellite
        if controller.revision != revision {
            let camera = store.camera
            let view = MKMapCamera(lookingAtCenter: camera.target.coordinate, fromDistance: camera.width * 1.04,
                                   pitch: camera.pitch, heading: camera.heading)
            map.setCamera(view, animated: controller.revision >= 0)
            controller.revision = revision
        }
        controller.redraw(map, selected: selected, layers: layers)
        controller.updateSites(on: map, visible: layers.contains(.sites))
        controller.updateOperations(on: map)
    }

    @MainActor final class Coordinator: NSObject, MKMapViewDelegate {
        let store: ConsoleStore
        fileprivate let overlay = DrawingOverlay()
        weak var renderer: MKOverlayRenderer?
        var revision = -1
        var mode: Basemap?
        var availability: Task<Void, Never>?
        private var sites: [SiteAnnotation] = []
        private var operations: [String: OperationAnnotation] = [:]
        private var coverage: MKCoordinateRegion?
        private var visibleRoads: [Int] = []
        var hasRendered = false

        init(store: ConsoleStore) {
            self.store = store
        }

        func beginAvailabilityCheck() {
            availability = Task { [weak self] in
                guard let self else { return }
                self.store.appleStatus = "Connecting"
                try? await Task.sleep(for: .seconds(10))
                if !Task.isCancelled, !self.hasRendered, self.store.basemap.isApple {
                    self.fallback()
                }
            }
        }

        func fallback() {
            guard store.basemap.isApple else { return }
            store.appleStatus = "Unavailable"
            store.basemap = .vector
            store.notice = "Apple imagery unavailable. Using the offline road map."
        }

        func mapView(_ mapView: MKMapView, didFailLoadingMapWithError error: any Error) {
            fallback()
        }

        func mapViewDidFinishRenderingMap(_ mapView: MKMapView, fullyRendered: Bool) {
            guard fullyRendered, store.basemap.isApple else { return }
            hasRendered = true
            availability?.cancel()
            store.appleStatus = "Available"
        }

        func mapView(_ mapView: MKMapView, rendererFor overlay: any MKOverlay) -> MKOverlayRenderer {
            guard let drawing = overlay as? DrawingOverlay else { return MKOverlayRenderer(overlay: overlay) }
            let result = CityOverlayRenderer(overlay: drawing)
            renderer = result
            return result
        }

        func redraw(_ map: MKMapView, selected: Int?, layers: Set<MapLayer>) {
            let region = map.region
            if let previous = coverage, abs(previous.center.latitude - region.center.latitude) < 0.001,
               abs(previous.center.longitude - region.center.longitude) < 0.001,
               abs(previous.span.longitudeDelta - region.span.longitudeDelta) < 0.001 {
                // Reuse the spatial query while the viewport is stable.
            } else {
                coverage = region
                visibleRoads = store.city.network.roadIDs(near: Geo(region.center.latitude, region.center.longitude),
                    latitudeSpan: region.span.latitudeDelta * 1.2, longitudeSpan: region.span.longitudeDelta * 1.2)
            }
            let distance = map.camera.centerCoordinateDistance
            overlay.install(DrawingSnapshot(city: store.city, layers: layers, selected: selected,
                roadDetail: distance < 22_000, vehicleDetail: distance < 12_000, detour: store.floodDetour, visibleRoads: visibleRoads))
            renderer?.setNeedsDisplay()
        }

        func mapView(_ mapView: MKMapView, regionDidChangeAnimated animated: Bool) {
            redraw(mapView, selected: store.selectedRoad, layers: store.layers)
        }

        @objc func clicked(_ recognizer: NSClickGestureRecognizer) {
            guard let map = recognizer.view as? MKMapView else { return }
            let tap = recognizer.location(in: map)
            guard !operations.values.contains(where: { pin in
                let point = map.convert(pin.coordinate, toPointTo: map)
                return hypot(point.x - tap.x, point.y - tap.y) < 15
            }) else { return }
            let coordinate = map.convert(tap, toCoordinateFrom: map)
            let point = Geo(coordinate.latitude, coordinate.longitude)
            let span = max(0.002, map.region.span.longitudeDelta / max(1, map.bounds.width) * 42)
            if let id = MapGraphics.nearest(to: tap, near: point, span: span, city: store.city,
                                            project: { map.convert($0.coordinate, toPointTo: map) }) {
                store.selectRoad(id)
            }
        }

        func updateOperations(on map: MKMapView) {
            var requested: [String: OperationAnnotation] = [:]
            let pins = store.eventPins
            for event in pins {
                requested[event.id] = OperationAnnotation(id: event.id, title: event.location,
                    point: event.point, icon: event.topic.icon, tint: NSColor(event.topic.color), isCamera: false)
            }
            if store.layers.contains(.cameras) {
                for camera in StreetCamera.all {
                    guard let point = camera.point else { continue }
                    requested[camera.id] = OperationAnnotation(id: camera.id, title: camera.name,
                        point: point, icon: "video.fill", tint: NSColor(Theme.cyan), isCamera: true)
                }
            }
            for (id, old) in operations where requested[id] == nil {
                map.removeAnnotation(old)
                operations.removeValue(forKey: id)
            }
            for (id, pin) in requested {
                if let current = operations[id] {
                    current.move(to: pin.coordinate)
                    current.title = pin.title
                } else {
                    operations[id] = pin
                    map.addAnnotation(pin)
                }
            }
        }

        func mapView(_ mapView: MKMapView, didSelect view: MKAnnotationView) {
            guard let pin = view.annotation as? OperationAnnotation else { return }
            mapView.deselectAnnotation(pin, animated: false)
            if pin.isCamera, let camera = StreetCamera.all.first(where: { $0.id == pin.id }) { store.showCamera(camera) }
            if !pin.isCamera, let event = store.events.first(where: { $0.id == pin.id }) { store.focus(event) }
        }

        func updateSites(on map: MKMapView, visible: Bool) {
            let ids = visible ? store.city.network.hospitalStops + store.city.network.pickupSites
                + (store.city.strategy.dispersePickup ? [store.city.pickupAnnex] : []) : []
            guard sites.map(\.id) != ids else { return }
            map.removeAnnotations(sites)
            sites = ids.map { SiteAnnotation(junction: store.city.network.nodes[$0], hospital: store.city.network.hospitalStops.contains($0)) }
            map.addAnnotations(sites)
        }

        func mapView(_ mapView: MKMapView, viewFor annotation: any MKAnnotation) -> MKAnnotationView? {
            if let pin = annotation as? OperationAnnotation {
                let reuse = "flow-operation"
                let view = (mapView.dequeueReusableAnnotationView(withIdentifier: reuse) as? MKMarkerAnnotationView)
                    ?? MKMarkerAnnotationView(annotation: pin, reuseIdentifier: reuse)
                view.annotation = pin
                view.glyphImage = NSImage(systemSymbolName: pin.icon, accessibilityDescription: pin.title)
                view.markerTintColor = pin.tint
                view.glyphTintColor = NSColor(Theme.background)
                view.titleVisibility = .hidden
                view.subtitleVisibility = .hidden
                view.displayPriority = pin.isCamera ? .required : .defaultHigh
                view.canShowCallout = false
                return view
            }
            guard let site = annotation as? SiteAnnotation else { return nil }
            let reuse = "flow-site"
            let view = (mapView.dequeueReusableAnnotationView(withIdentifier: reuse) as? MKMarkerAnnotationView)
                ?? MKMarkerAnnotationView(annotation: site, reuseIdentifier: reuse)
            view.annotation = site
            view.glyphImage = NSImage(systemSymbolName: site.hospital ? "cross.fill" : "graduationcap.fill", accessibilityDescription: site.title)
            view.markerTintColor = site.hospital ? NSColor.systemTeal : NSColor.systemPurple
            view.canShowCallout = true
            return view
        }
    }
}

private final class OperationAnnotation: NSObject, MKAnnotation {
    let id: String
    let icon: String
    let tint: NSColor
    let isCamera: Bool
    @objc dynamic var title: String?
    @objc dynamic var coordinate: CLLocationCoordinate2D

    init(id: String, title: String, point: Geo, icon: String, tint: NSColor, isCamera: Bool) {
        self.id = id
        self.title = title
        coordinate = point.coordinate
        self.icon = icon
        self.tint = tint
        self.isCamera = isCamera
    }

    func move(to point: CLLocationCoordinate2D) {
        if point.latitude != coordinate.latitude || point.longitude != coordinate.longitude { coordinate = point }
    }
}

private final class SiteAnnotation: NSObject, MKAnnotation {
    let id: Int
    let hospital: Bool
    let title: String?
    let coordinate: CLLocationCoordinate2D

    init(junction: Junction, hospital: Bool) {
        id = junction.id
        self.hospital = hospital
        title = junction.name
        coordinate = junction.point.coordinate
    }
}

private struct DrawingSnapshot {
    struct Line {
        let points: [MKMapPoint]
        let color: CGColor
        let width: CGFloat
        var dash: [CGFloat] = []
        var fill = false
        var bounds: MKMapRect {
            points.reduce(MKMapRect.null) { rect, point in
                rect.union(MKMapRect(x: point.x, y: point.y, width: 1, height: 1))
            }
        }
    }

    struct Dot {
        let point: MKMapPoint
        let color: CGColor
        let radius: CGFloat
    }

    var lines: [Line] = []
    var dots: [Dot] = []

    @MainActor init(city: City, layers: Set<MapLayer>, selected: Int?, roadDetail: Bool, vehicleDetail: Bool,
                    detour: [Int], visibleRoads: [Int]) {
        func append(_ coordinates: [Geo], _ color: Color, _ width: CGFloat, dash: [CGFloat] = [], fill: Bool = false) {
            lines.append(Line(points: coordinates.map { MKMapPoint($0.coordinate) },
                              color: NSColor(color).cgColor, width: width, dash: dash, fill: fill))
        }
        if layers.contains(.flood) {
            for zone in MapGraphics.floodPolygons(in: city) {
                append(zone, Theme.blue.opacity(0.23), 1, fill: true)
                append(zone + zone.prefix(1), Theme.blue, 1.3, dash: [4, 4])
            }
        }
        if layers.contains(.traffic) {
            let metro = city.network.isMetro
            for id in visibleRoads {
                let road = city.network.roads[id]
                let state = city.edges[id]
                guard MapGraphics.showsRoad(road, state: state, detail: roadDetail, metro: metro) else { continue }
                let color = MapGraphics.roadColor(state)
                let busy = state.closed || state.queue >= 3 || state.saturation >= 0.39
                let width = roadDetail ? (busy ? 2.2 : 1.4) : (busy ? 2.0 : 0.95)
                let alpha = busy ? 0.95 : roadDetail ? 0.77 : 0.49
                append(MapGraphics.geometry(road, metro: metro), color.opacity(alpha), width, dash: state.closed ? [3, 4] : [])
            }
        }
        if layers.contains(.routes), let mission = city.dispatch, mission.arrived == nil {
            let vehicle = city.vehicles.first { $0.id == mission.id }
            let route = vehicle.map { Array($0.route.dropFirst($0.leg)) } ?? mission.baseline
            if route != mission.baseline {
                for id in mission.baseline { append(city.network.roads[id].geometry, Theme.cyan.opacity(0.50), 2, dash: [4, 4]) }
            }
            for id in route {
                let road = city.network.roads[id]
                let points = road.geometry(startingAt: vehicle?.edge == id ? (vehicle?.progress ?? 0) : 0)
                guard points.count > 1 else { continue }
                append(points, Theme.cyan.opacity(0.23), 10)
                append(points, city.edges[id].closed ? Theme.red : Theme.cyan, 3.4)
            }
        }
        for id in detour {
            append(city.network.roads[id].geometry, Theme.detour.opacity(0.18), 7)
            append(city.network.roads[id].geometry, Theme.detour, 2.8, dash: [5, 4])
        }
        if let selected { append(city.network.roads[selected].geometry, Theme.text, 3.2) }
        if vehicleDetail, layers.contains(.risk) {
            for id in visibleRoads where city.edges[id].risk.score >= 28 {
                let road = city.network.roads[id]
                dots.append(Dot(point: MKMapPoint(road.position(road.length * 0.85).coordinate),
                                color: NSColor(Theme.orange.opacity(0.42)).cgColor, radius: 7))
            }
        }
        if vehicleDetail, layers.contains(.signals) {
            let nodes = Set(visibleRoads.map { city.network.roads[$0].to }).sorted()
            for id in nodes where city.network.nodes[id].signal {
                let node = city.network.nodes[id]
                let signal = city.signals[id]
                let tint = signal.priority ? Theme.cyan : signal.phase < 0 ? Theme.red : signal.phase == 0 ? Theme.mint : Theme.amber
                dots.append(Dot(point: MKMapPoint(node.point.coordinate), color: NSColor(tint).cgColor, radius: signal.priority ? 5 : 2.4))
            }
        }
        if vehicleDetail && layers.contains(.vehicles) || layers.contains(.routes) {
            for vehicle in city.vehicles where (vehicleDetail && layers.contains(.vehicles)) || vehicle.kind == .ambulance {
                guard let id = vehicle.edge else { continue }
                let tint = switch vehicle.kind {
                case .car: Theme.text
                case .motorcycle: Theme.amber
                case .bus: Theme.blue
                case .ambulance: Theme.cyan
                }
                let point = MKMapPoint(city.network.roads[id].position(vehicle.progress, leftOffset: 4).coordinate)
                if vehicle.kind == .ambulance {
                    dots.append(Dot(point: point, color: NSColor(tint.opacity(0.35)).cgColor, radius: 12))
                }
                dots.append(Dot(point: point, color: NSColor(tint).cgColor,
                                radius: vehicle.kind == .ambulance ? 6 : vehicle.kind == .bus ? 2.5 : 1.4))
            }
        }
    }
}

private final class DrawingOverlay: NSObject, MKOverlay {
    let coordinate = RoadNetwork.corridorCenter.coordinate
    let boundingMapRect: MKMapRect = {
        let a = MKMapPoint(Geo(14.02, 100.27).coordinate)
        let b = MKMapPoint(Geo(13.45, 101.02).coordinate)
        return MKMapRect(x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y)
    }()
    private let lock = NSLock()
    private var value: DrawingSnapshot?

    fileprivate func install(_ value: DrawingSnapshot) {
        lock.withLock { self.value = value }
    }

    func snapshot() -> DrawingSnapshot? {
        lock.withLock { value }
    }
}

private final class CityOverlayRenderer: MKOverlayRenderer {
    override func draw(_ mapRect: MKMapRect, zoomScale: MKZoomScale, in context: CGContext) {
        guard let data = (overlay as? DrawingOverlay)?.snapshot(), zoomScale > 0 else { return }
        context.setLineCap(.round)
        context.setLineJoin(.round)
        let visible = mapRect.insetBy(dx: -14 / zoomScale, dy: -14 / zoomScale)
        for line in data.lines where line.bounds.intersects(visible) {
            guard let first = line.points.first else { continue }
            context.beginPath()
            context.move(to: point(for: first))
            for point in line.points.dropFirst() { context.addLine(to: self.point(for: point)) }
            if line.fill {
                context.closePath()
                context.setFillColor(line.color)
                context.fillPath()
            } else {
                context.setStrokeColor(line.color)
                context.setLineWidth(line.width / zoomScale)
                context.setLineDash(phase: 0, lengths: line.dash.map { $0 / zoomScale })
                context.strokePath()
            }
        }
        for dot in data.dots where visible.contains(dot.point) {
            let p = point(for: dot.point)
            let r = dot.radius / zoomScale
            context.setFillColor(dot.color)
            context.fillEllipse(in: CGRect(x: p.x - r, y: p.y - r, width: 2 * r, height: 2 * r))
        }
    }
}
