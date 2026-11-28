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
        let vehicleDetail = map.camera.centerCoordinateDistance < 12_000
        controller.overlay.install(DrawingSnapshot(city: store.city, layers: layers, selected: selected, detail: vehicleDetail, detour: store.floodDetour))
        controller.renderer?.setNeedsDisplay()
        controller.updateSites(on: map, visible: layers.contains(.sites))
    }

    @MainActor final class Coordinator: NSObject, MKMapViewDelegate {
        let store: ConsoleStore
        fileprivate let overlay = DrawingOverlay()
        weak var renderer: MKOverlayRenderer?
        var revision = -1
        var mode: Basemap?
        var availability: Task<Void, Never>?
        private var sites: [SiteAnnotation] = []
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
            store.notice = "Apple imagery unavailable. Using the offline schematic."
            store.corridorView()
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

        func mapView(_ mapView: MKMapView, regionDidChangeAnimated animated: Bool) {
            let detail = mapView.camera.centerCoordinateDistance < 12_000
            overlay.install(DrawingSnapshot(city: store.city, layers: store.layers, selected: store.selectedRoad, detail: detail, detour: store.floodDetour))
            renderer?.setNeedsDisplay()
        }

        @objc func clicked(_ recognizer: NSClickGestureRecognizer) {
            guard let map = recognizer.view as? MKMapView else { return }
            let tap = recognizer.location(in: map)
            if let id = MapGraphics.nearest(to: tap, city: store.city, project: { map.convert($0.coordinate, toPointTo: map) }) {
                store.selectRoad(id)
            }
        }

        func updateSites(on map: MKMapView, visible: Bool) {
            let ids = visible ? RoadNetwork.hospitals + [RoadNetwork.school]
                + (store.city.strategy.dispersePickup ? [RoadNetwork.pickupAnnex] : []) : []
            guard sites.map(\.id) != ids else { return }
            map.removeAnnotations(sites)
            sites = ids.map { SiteAnnotation(junction: store.city.network.nodes[$0], hospital: RoadNetwork.hospitals.contains($0)) }
            map.addAnnotations(sites)
        }

        func mapView(_ mapView: MKMapView, viewFor annotation: any MKAnnotation) -> MKAnnotationView? {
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
    }

    struct Dot {
        let point: MKMapPoint
        let color: CGColor
        let radius: CGFloat
    }

    var lines: [Line] = []
    var dots: [Dot] = []

    @MainActor init(city: City, layers: Set<MapLayer>, selected: Int?, detail: Bool, detour: [Int]) {
        func append(_ coordinates: [Geo], _ color: Color, _ width: CGFloat, dash: [CGFloat] = [], fill: Bool = false) {
            lines.append(Line(points: coordinates.map { MKMapPoint($0.coordinate) },
                              color: NSColor(color).cgColor, width: width, dash: dash, fill: fill))
        }
        if layers.contains(.flood), city.floodLevel > 0 {
            let zone = MapGraphics.polygon(level: city.floodLevel)
            append(zone, Theme.blue.opacity(0.23), 1, fill: true)
            append(zone + zone.prefix(1), Theme.blue, 1.3, dash: [4, 4])
        }
        if layers.contains(.traffic) {
            for road in city.network.roads {
                let state = city.edges[road.id]
                append([road.position(0, leftOffset: 9), road.position(road.length, leftOffset: 9)],
                       MapGraphics.roadColor(state), 2.1, dash: state.closed ? [3, 4] : [])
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
                let points = [vehicle?.edge == id ? road.position(vehicle!.progress) : road.geometry[0], road.geometry.last!]
                append(points, Theme.cyan.opacity(0.23), 10)
                append(points, city.edges[id].closed ? Theme.red : Theme.cyan, 3.4)
            }
        }
        for id in detour {
            append(city.network.roads[id].geometry, Theme.detour.opacity(0.18), 7)
            append(city.network.roads[id].geometry, Theme.detour, 2.8, dash: [5, 4])
        }
        if let selected { append(city.network.roads[selected].geometry, Theme.text, 3.2) }
        if detail, layers.contains(.risk) {
            for road in city.network.roads where city.edges[road.id].risk.score >= 28 {
                dots.append(Dot(point: MKMapPoint(road.position(road.length * 0.85).coordinate),
                                color: NSColor(Theme.orange.opacity(0.42)).cgColor, radius: 7))
            }
        }
        if detail, layers.contains(.signals) {
            for node in city.network.nodes where node.signal {
                let signal = city.signals[node.id]
                let tint = signal.priority ? Theme.cyan : signal.phase < 0 ? Theme.red : signal.phase == 0 ? Theme.mint : Theme.amber
                dots.append(Dot(point: MKMapPoint(node.point.coordinate), color: NSColor(tint).cgColor, radius: signal.priority ? 5 : 2.4))
            }
        }
        if detail && layers.contains(.vehicles) || layers.contains(.routes) {
            for vehicle in city.vehicles where (detail && layers.contains(.vehicles)) || vehicle.kind == .ambulance {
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
        let a = MKMapPoint(Geo(13.78, 100.51).coordinate)
        let b = MKMapPoint(Geo(13.69, 100.61).coordinate)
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
        for line in data.lines {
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
        for dot in data.dots {
            let p = point(for: dot.point)
            let r = dot.radius / zoomScale
            context.setFillColor(dot.color)
            context.fillEllipse(in: CGRect(x: p.x - r, y: p.y - r, width: 2 * r, height: 2 * r))
        }
    }
}
