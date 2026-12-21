import SwiftUI
import WebKit
import UniformTypeIdentifiers

/// Hosts the study app (the same code as the web version, bundled offline)
/// and bridges it to the native lock.
struct StudyWebView: UIViewRepresentable {
    var gateRequest: Int

    static let scheme = "studygate"
    static let startURL = URL(string: "\(scheme)://app/index.html")!

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(BundleSchemeHandler(), forURLScheme: Self.scheme)
        config.userContentController.add(context.coordinator, name: "gate")
        config.websiteDataStore = .default()
        let web = WKWebView(frame: .zero, configuration: config)
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.contentInsetAdjustmentBehavior = .automatic
        #if DEBUG
        if #available(iOS 16.4, *) { web.isInspectable = true }
        #endif
        context.coordinator.webView = web
        web.load(URLRequest(url: Self.startURL))
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {
        if gateRequest != context.coordinator.lastGateRequest {
            context.coordinator.lastGateRequest = gateRequest
            context.coordinator.showGate()
        }
    }

    final class Coordinator: NSObject, WKScriptMessageHandler {
        weak var webView: WKWebView?
        var lastGateRequest = 0

        func showGate() {
            webView?.evaluateJavaScript("location.hash = '#/gate?t=' + Date.now()")
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
            Task { @MainActor in
                switch type {
                case "unlocked":
                    let minutes = (body["minutes"] as? Int) ?? BlockStore.unlockMinutes
                    BlockStore.unlock(minutes: minutes)
                case "openLockSettings":
                    AppState.shared.showLockSettings = true
                case "setUnlockMinutes":
                    if let m = body["minutes"] as? Int { BlockStore.unlockMinutes = m }
                default:
                    break
                }
            }
        }
    }
}

/// Serves the bundled `web` folder at studygate://app/… so IndexedDB and wasm work offline.
final class BundleSchemeHandler: NSObject, WKURLSchemeHandler {
    private let root = Bundle.main.url(forResource: "web", withExtension: nil)!

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        var path = url.path
        if path.isEmpty || path == "/" { path = "/index.html" }
        let file = root.appendingPathComponent(String(path.dropFirst())).standardizedFileURL
        guard file.path.hasPrefix(root.standardizedFileURL.path), let data = try? Data(contentsOf: file) else {
            task.didReceive(HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: nil)!)
            task.didFinish()
            return
        }
        let ext = file.pathExtension.lowercased()
        let mime: String = {
            switch ext {
            case "html": return "text/html; charset=utf-8"
            case "js", "mjs": return "text/javascript; charset=utf-8"
            case "css": return "text/css; charset=utf-8"
            case "wasm": return "application/wasm"
            case "json", "webmanifest": return "application/json"
            default: return UTType(filenameExtension: ext)?.preferredMIMEType ?? "application/octet-stream"
            }
        }()
        let headers = ["Content-Type": mime, "Content-Length": "\(data.count)", "Cache-Control": "no-cache"]
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
