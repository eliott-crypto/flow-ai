import FlowCore
import SwiftUI
import WebKit

struct StreetCamera: Identifiable, Equatable {
    let id: String
    let name: String
    let area: String
    let provider: String
    let point: Geo?
    let page: URL
    let videoID: String?
    var hasDirectoryView: Bool { id == "doh" }

    static let all: [StreetCamera] = [
        StreetCamera(id: "soi19", name: "Sukhumvit Road · Soi 19", area: "Asok", provider: "The Real Samui Webcam",
                     point: Geo(13.7384, 100.5594), page: URL(string: "https://www.youtube.com/watch?v=Q71sLS8h9a4")!, videoID: "Q71sLS8h9a4"),
        StreetCamera(id: "soi11", name: "Sukhumvit Road · Soi 11", area: "Nana", provider: "The Real Samui Webcam",
                     point: Geo(13.7421, 100.5562), page: URL(string: "https://www.youtube.com/watch?v=UemFRPrl1hk")!, videoID: "UemFRPrl1hk"),
        StreetCamera(id: "phetchaburi", name: "Phetchaburi Road", area: "Makkasan", provider: "SkylineWebcams",
                     point: Geo(13.7495, 100.5520),
                     page: URL(string: "https://www.skylinewebcams.com/en/webcam/thailand/central-thailand/bangkok/petchaburi-road.html")!, videoID: nil),
        StreetCamera(id: "doh", name: "Bangkok highway CCTV", area: "Bangkok and vicinity", provider: "Thailand Department of Highways",
                     point: nil, page: URL(string: "https://www.highwaytraffic.go.th/DOHMobile/Modules/CCTV2.aspx?group=%E0%B8%81%E0%B8%A3%E0%B8%B8%E0%B8%87%E0%B9%80%E0%B8%97%E0%B8%9E%E0%B9%81%E0%B8%A5%E0%B8%B0%E0%B8%9B%E0%B8%A3%E0%B8%B4%E0%B8%A1%E0%B8%93%E0%B8%91%E0%B8%A5")!, videoID: nil),
        StreetCamera(id: "bma", name: "BMA Traffic directory", area: "Bangkok", provider: "Bangkok Metropolitan Administration",
                     point: nil, page: URL(string: "https://traffic.bangkok.go.th/index.html")!, videoID: nil)
    ]
}

enum FeedStatus: Equatable {
    case loading, ready, playing, unavailable
    var text: String {
        switch self {
        case .loading: "CONNECTING TO PROVIDER"
        case .ready: "PLAYER READY"
        case .playing: "PROVIDER VIDEO PLAYING"
        case .unavailable: "PREVIEW UNAVAILABLE"
        }
    }
}

struct CameraSheet: View {
    @Bindable var store: ConsoleStore
    let camera: StreetCamera
    @State private var status = FeedStatus.loading

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 5) {
                    Label(camera.provider, systemImage: "video").micro(Theme.cyan)
                    Text(camera.name).font(.system(size: 23, weight: .bold))
                    Text(camera.area).foregroundStyle(Theme.muted).font(.system(size: 12))
                }
                Spacer()
                IconControl(icon: "xmark", help: "Close camera") { store.sheet = nil }
            }
            if let video = camera.videoID {
                StatusTag(title: status.text, color: status == .playing ? Theme.mint : status == .unavailable ? Theme.amber : Theme.blue)
                ZStack {
                    Color.black
                    EmbeddedCamera(videoID: video, onStatus: { next in
                        status = next
                        store.feedStatus = next
                    }).accessibilityIdentifier("camera-player")
                    if status == .loading { ProgressView().controlSize(.small).allowsHitTesting(false) }
                    if status == .unavailable {
                        VStack(spacing: 8) {
                            Image(systemName: "video.slash").font(.title2)
                            Text("The provider player could not start.").font(.system(size: 12))
                        }.foregroundStyle(Theme.muted).allowsHitTesting(false)
                    }
                }.frame(height: 380).clipShape(RoundedRectangle(cornerRadius: 6))
            } else if camera.hasDirectoryView {
                StatusTag(title: "PUBLIC CCTV DIRECTORY", color: Theme.blue, dot: false)
                Text("Select a camera in the Department of Highways viewer. Check the provider timestamp for freshness.")
                    .font(.system(size: 12)).foregroundStyle(Theme.muted)
                CameraDirectory(url: camera.page).frame(height: 410).clipShape(RoundedRectangle(cornerRadius: 6))
            } else {
                let isDirectory = camera.point == nil
                StatusTag(title: isDirectory ? "PUBLIC CCTV DIRECTORY" : "PROVIDER VIEWER", color: Theme.blue, dot: false)
                Text(isDirectory
                     ? "Select a camera in the agency’s viewer. Picture formats and timestamps vary by site."
                     : "Open the publisher’s player to watch the Phetchaburi Road camera.")
                    .font(.system(size: 13)).foregroundStyle(Theme.muted)
            }
            HStack {
                Text(camera.point == nil ? "Agency coverage and freshness vary." : "Public street camera · independent of the simulation")
                    .font(.system(size: 11)).foregroundStyle(Theme.muted)
                Spacer()
                Link(destination: camera.page) { Label("Open provider", systemImage: "arrow.up.right.square") }
                    .font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.cyan)
            }
        }
        .padding(18)
        .frame(width: camera.videoID != nil || camera.hasDirectoryView ? 705 : 520)
        .background(Theme.surface)
        .task {
            guard camera.videoID != nil else { return }
            try? await Task.sleep(for: .seconds(12))
            if !Task.isCancelled && status == .loading {
                status = .unavailable
                store.feedStatus = .unavailable
            }
        }
    }
}

private struct CameraDirectory: NSViewRepresentable {
    let url: URL

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: .zero, configuration: config)
        view.load(URLRequest(url: url))
        return view
    }

    func updateNSView(_ view: WKWebView, context: Context) {}
}

private struct EmbeddedCamera: NSViewRepresentable {
    let videoID: String
    let onStatus: (FeedStatus) -> Void

    private static let origin = "https://com.flow.bangkok"

    func makeCoordinator() -> Coordinator { Coordinator(onStatus: onStatus) }

    func makeNSView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.add(context.coordinator, name: "flowVideo")
        let verifying = BuildVerification.outputDirectory != nil
        if verifying { configuration.mediaTypesRequiringUserActionForPlayback = [] }
        let verifyPlayback = verifying ? "event.target.mute(); event.target.playVideo();" : ""
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = context.coordinator
        let source = "https://www.youtube-nocookie.com/embed/\(videoID)?enablejsapi=1&playsinline=1&origin=https%3A%2F%2Fcom.flow.bangkok"
        let html = """
        <!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
        <meta name="referrer" content="strict-origin-when-cross-origin">
        <style>html,body,iframe{margin:0;border:0;width:100%;height:100%;background:#000;overflow:hidden}</style></head>
        <body><iframe id="camera" title="Public street camera" src="\(source)"
         allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen></iframe>
        <script src="https://www.youtube.com/iframe_api"></script><script>
        function send(value) { window.webkit.messageHandlers.flowVideo.postMessage(value); }
        function onYouTubeIframeAPIReady() {
          new YT.Player('camera', { events: {
            onReady: event => { send('ready'); \(verifyPlayback) },
            onStateChange: event => { if (event.data === 1) send('playing'); },
            onError: event => send('unavailable')
          }});
        }
        </script></body></html>
        """
        view.loadHTMLString(html, baseURL: URL(string: Self.origin + "/")!)
        return view
    }

    func updateNSView(_ view: WKWebView, context: Context) {}

    static func dismantleNSView(_ view: WKWebView, coordinator: Coordinator) {
        view.stopLoading()
        view.configuration.userContentController.removeScriptMessageHandler(forName: "flowVideo")
    }

    @MainActor final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        let onStatus: (FeedStatus) -> Void
        init(onStatus: @escaping (FeedStatus) -> Void) { self.onStatus = onStatus }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame, let event = message.body as? String else { return }
            switch event {
            case "ready": onStatus(.ready)
            case "playing": onStatus(.playing)
            case "unavailable": onStatus(.unavailable)
            default: break
            }
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            onStatus(.unavailable)
        }
    }
}
