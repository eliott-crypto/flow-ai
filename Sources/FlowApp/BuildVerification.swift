import AppKit
import FlowCore
import SwiftUI

@MainActor enum BuildVerification {
    static var outputDirectory: URL? {
        let args = ProcessInfo.processInfo.arguments
        guard let index = args.firstIndex(of: "--verify-app"), args.indices.contains(index + 1) else { return nil }
        return URL(fileURLWithPath: args[index + 1], isDirectory: true)
    }

    struct Report: Codable {
        let windowTitle: String
        let initialMetrics: Metrics
        let finalMetrics: Metrics
        let observedModules: [String]
        let comparison: Comparison
        let appleMapStatus: String
        let roadGeometrySource: String
        let cameraPlaybackStatus: String
        let optimisationWallSeconds: Double
        let reportedAreas: Int
    }

    static func run(_ store: ConsoleStore, output: URL) async {
        do {
            try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
            store.playback = false
            let initial = store.city.metrics
            guard store.basemap == .vector, initial.active >= 300, store.city.network.isMetro else { throw Failure.offlineStartup }
            var mainWindow: NSWindow?
            for _ in 0..<60 {
                mainWindow = NSApp.windows.first { $0.isVisible && ($0.contentView?.bounds.width ?? 0) >= 1000 }
                if mainWindow != nil { break }
                try await Task.sleep(for: .milliseconds(50))
            }
            guard let mainWindow, let content = mainWindow.contentView else { throw Failure.noWindow }
            try await Task.sleep(for: .milliseconds(180))
            try capture(content, to: output.appendingPathComponent("overview.png"))
            store.speed = 10
            store.playback = true
            for _ in 0..<30 where store.city.time == 0 { try await Task.sleep(for: .milliseconds(50)) }
            store.playback = false
            let pausedAt = store.city.time
            try await Task.sleep(for: .milliseconds(240))
            guard pausedAt > 0, store.city.time == pausedAt else { throw Failure.playback }

            store.startDemo()
            store.playback = false
            for _ in 0..<DemoAct.allCases.count where store.demo?.awaitingDecision == false { store.nextAct() }
            guard store.demo?.awaitingDecision == true else { throw Failure.decision }
            let modules = Array(Set(store.events.map { $0.topic.rawValue })).sorted()
            guard Set(modules) == Set(Topic.allCases.map(\.rawValue)) else { throw Failure.missingEvents }
            let areas = Set(store.events.compactMap(\.districtID)).count
            guard areas >= 10 else { throw Failure.missingEvents }
            let trialStart = Date()
            store.runTrials(apply: true)
            for _ in 0..<1800 where store.evaluating { try await Task.sleep(for: .milliseconds(50)) }
            let evaluationSeconds = Date().timeIntervalSince(trialStart)
            store.playback = false
            guard let comparison = store.comparison else { throw Failure.decision }
            store.nextAct()
            guard store.demo?.finished == true, store.city.dispatch?.arrived != nil else { throw Failure.finish }

            var activeSheet: NSWindow?
            for _ in 0..<45 {
                activeSheet = mainWindow.attachedSheet
                if activeSheet?.isVisible == true { break }
                try await Task.sleep(for: .milliseconds(50))
            }
            guard let sheetContent = activeSheet?.contentView else { throw Failure.noWindow }
            try await Task.sleep(for: .milliseconds(230))
            try capture(sheetContent, to: output.appendingPathComponent("results.png"))

            store.sheet = nil
            store.select(.overview)
            store.basemap = .satellite
            for _ in 0..<220 where store.appleStatus != "Available" && store.appleStatus != "Unavailable" {
                try await Task.sleep(for: .milliseconds(50))
            }
            guard store.appleStatus == "Available" || (store.appleStatus == "Unavailable" && store.basemap == .vector) else {
                throw Failure.providerRecovery
            }
            if store.appleStatus == "Available" {
                try capture(content, to: output.appendingPathComponent("apple-maps.png"))
            }
            let mapStatus = store.appleStatus
            store.cityView()
            store.select(.cameras)
            try await Task.sleep(for: .milliseconds(270))
            try capture(content, to: output.appendingPathComponent("camera-directory.png"))
            if let camera = StreetCamera.all.first {
                store.showCamera(camera)
                for _ in 0..<170 where store.feedStatus != .playing && store.feedStatus != .unavailable {
                    try await Task.sleep(for: .milliseconds(100))
                }
            }
            let report = Report(windowTitle: mainWindow.title, initialMetrics: initial, finalMetrics: store.city.metrics,
                                observedModules: modules, comparison: comparison, appleMapStatus: mapStatus,
                                roadGeometrySource: store.city.network.snapshot, cameraPlaybackStatus: store.feedStatus.text,
                                optimisationWallSeconds: evaluationSeconds, reportedAreas: areas)
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
            try encoder.encode(report).write(to: output.appendingPathComponent("report.json"), options: .atomic)
        } catch {
            try? Data(String(describing: error).utf8).write(to: output.appendingPathComponent("error.txt"), options: .atomic)
        }
        NSApp.terminate(nil)
    }

    private static func capture(_ view: NSView, to url: URL) throws {
        view.layoutSubtreeIfNeeded()
        guard let bitmap = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { throw Failure.noSnapshot }
        view.cacheDisplay(in: view.bounds, to: bitmap)
        guard let png = bitmap.representation(using: .png, properties: [:]) else { throw Failure.noSnapshot }
        try png.write(to: url, options: .atomic)
    }

    private enum Failure: Error {
        case offlineStartup, noWindow, noSnapshot, playback, decision, missingEvents, finish, providerRecovery
    }
}
