import UIKit
import Network
import WebKit

// WKUserContentController retains its handlers.
private final class ExportHandler: NSObject, WKScriptMessageHandler {
    weak var owner: DashboardController?
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        owner?.exportFile(message)
    }
}

final class DashboardController: UIViewController, WKNavigationDelegate, WKUIDelegate, UIDocumentPickerDelegate {
    private static let host = DispatchQueue(label: "WiFiTest.host")
    private var monitor: NWPathMonitor?
    private var generation = 0
    private var page: WKWebView?
    private var policy: DashboardPolicy?
    private var pendingLink: ConnectionLink?
    private var linkExpires: TimeInterval = 0
    private var sendingLink = false
    private var connected = false
    private var confirmation: UIAlertController?
    private var reply: (@MainActor (Bool) -> Void)?
    private var temporaryFolder: URL?
    private var backgroundTask = UIBackgroundTaskIdentifier.invalid

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 11/255, green: 11/255, blue: 10/255, alpha: 1)
        status(failed: false)
    }

    private func status(failed: Bool) {
        removePage()
        let stack = UIStackView()
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 16
        let label = UILabel()
        label.numberOfLines = 0
        label.textAlignment = .center
        label.font = .preferredFont(forTextStyle: .body)
        label.adjustsFontForContentSizeCategory = true
        label.text = failed ? String(localized: "Could not open the local dashboard.") :
                              String(localized: "Opening WiFi Test…")
        stack.addArrangedSubview(label)
        if failed {
            let retry = UIButton(type: .system)
            retry.setTitle(String(localized: "Retry"), for: .normal)
            retry.tintColor = UIColor(red: 191/255, green: 251/255, blue: 13/255, alpha: 1)
            retry.heightAnchor.constraint(greaterThanOrEqualToConstant: 48).isActive = true
            retry.addAction(UIAction { [weak self] _ in
                self?.status(failed: false)
                self?.connect()
            }, for: .touchUpInside)
            stack.addArrangedSubview(retry)
        }
        install(stack)
    }

    private func install(_ panel: UIView) {
        view.subviews.forEach { $0.removeFromSuperview() }
        view.addSubview(panel)
        panel.translatesAutoresizingMaskIntoConstraints = false
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            panel.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            panel.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            panel.centerYAnchor.constraint(equalTo: safe.centerYAnchor),
            panel.heightAnchor.constraint(lessThanOrEqualTo: safe.heightAnchor)
        ])
        if panel is WKWebView {
            panel.heightAnchor.constraint(equalTo: safe.heightAnchor).isActive = true
        }
    }

    func receive(_ target: ConnectionLink) {
        pendingLink = target
        linkExpires = ProcessInfo.processInfo.systemUptime + 30
        deliverLink()
    }

    // didFinish may precede the dynamically loaded dashboard module or the
    // first session snapshot. Retry a pending link only until acknowledged.
    private func deliverLink() {
        if ProcessInfo.processInfo.systemUptime >= linkExpires { pendingLink = nil }
        guard connected, monitor != nil, !sendingLink, let target = pendingLink,
              let page, !page.isLoading, policy?.allows(page.url) == true else { return }
        pendingLink = nil
        sendingLink = true
        page.evaluateJavaScript(target.script) { [weak self, weak page] value, _ in
            guard let self, let page, page === self.page else { return }
            self.sendingLink = false
            if value as? Bool == false && self.pendingLink == nil {
                self.pendingLink = target
            }
            if self.pendingLink != nil {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in
                    self?.deliverLink()
                }
            }
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if webView === page { deliverLink() }
    }

    func enter() {
        loadViewIfNeeded()
        monitor?.cancel()
        let network = NWPathMonitor()
        network.pathUpdateHandler = { [weak self, weak network] _ in
            Task { @MainActor in
                guard let network, self?.monitor === network else { return }
                self?.connect()
            }
        }
        monitor = network
        network.start(queue: .main)
    }

    func leave() {
        connected = false
        generation += 1
        monitor?.cancel()
        monitor = nil
        cancelConfirmation()
        endCleanup()
        backgroundTask = UIApplication.shared.beginBackgroundTask { [weak self] in self?.endCleanup() }
        let task = backgroundTask
        // The scene can disconnect before cancellation finishes. Keep the task
        // owner alive until UIKit gets its matching endBackgroundTask call.
        Self.host.async { [self] in
            WiFiCancel()
            DispatchQueue.main.async { [self] in
                if backgroundTask == task { endCleanup() }
            }
        }
    }

    private func endCleanup() {
        if backgroundTask != .invalid {
            UIApplication.shared.endBackgroundTask(backgroundTask)
            backgroundTask = .invalid
        }
    }

    func close() {
        generation += 1
        monitor?.cancel()
        monitor = nil
        removePage()
        clearExport()
        Self.host.async { WiFiStop() }
    }

    private func connect() {
        guard let monitor else { return }
        connected = false
        let media = mediaByName(monitor.currentPath.availableInterfaces.map { ($0.name, $0.type) })
        generation += 1
        let request = generation
        Self.host.async { [weak self] in
            let result = Self.start(media)
            DispatchQueue.main.async { [weak self] in
                guard let self, request == self.generation else { return }
                guard let result else { self.status(failed: true); return }
                if self.policy?.url != result.url { self.show(result) }
                self.connected = true
                self.deliverLink()
            }
        }
    }

    nonisolated private static func start(_ media: [String: String]) -> DashboardPolicy? {
        guard let directory = try? FileManager.default.url(for: .applicationSupportDirectory,
            in: .userDomainMask, appropriateFor: nil, create: true),
            let pointer = WiFiStart(directory.path, localLinks(media)) else { return nil }
        defer { WiFiFree(pointer) }
        return DashboardPolicy(String(cString: pointer))
    }

    private func removePage() {
        connected = false
        sendingLink = false
        cancelConfirmation()
        page?.navigationDelegate = nil
        page?.uiDelegate = nil
        page?.stopLoading()
        page?.configuration.userContentController.removeScriptMessageHandler(forName: "wifiExport")
        page?.removeFromSuperview()
        page = nil
        policy = nil
    }

    private func show(_ result: DashboardPolicy) {
        removePage()
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        let handler = ExportHandler()
        handler.owner = self
        config.userContentController.add(handler, name: "wifiExport")
        let panel = WKWebView(frame: .zero, configuration: config)
        panel.navigationDelegate = self
        panel.uiDelegate = self
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.scrollView.contentInsetAdjustmentBehavior = .never
        install(panel)
        page = panel
        policy = result
        panel.load(URLRequest(url: result.url))
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        let allowed = webView === page && action.targetFrame?.isMainFrame == true &&
            policy?.allows(action.request.url) == true
        decisionHandler(allowed ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if webView === page { status(failed: true) }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if webView === page { status(failed: true) }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView === page { status(failed: true) }
    }

    private func trusted(_ frame: WKFrameInfo) -> Bool {
        let origin = frame.securityOrigin
        return monitor != nil && frame.isMainFrame && frame.webView === page &&
            origin.protocol == "http" && origin.host == "127.0.0.1" && origin.port == policy?.port &&
            policy?.allows(page?.url) == true && presentedViewController == nil
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void) {
        guard trusted(frame), confirmation == nil else { completionHandler(false); return }
        let alert = UIAlertController(title: "WiFi Test", message: message, preferredStyle: .alert)
        confirmation = alert
        reply = completionHandler
        alert.addAction(UIAlertAction(title: String(localized: "Cancel"), style: .cancel) { [weak self, weak alert] _ in
            self?.finishConfirmation(alert, accepted: false)
        })
        // The next JavaScript instruction may present the Files picker.
        // Finish the alert transition before resuming the page.
        alert.addAction(UIAlertAction(title: String(localized: "OK"), style: .default) { [weak self, weak alert] _ in
            guard let alert else { return }
            if alert.presentingViewController == nil {
                self?.finishConfirmation(alert, accepted: true)
            } else {
                alert.dismiss(animated: true) { self?.finishConfirmation(alert, accepted: true) }
            }
        })
        present(alert, animated: true)
    }

    // WebKit must receive exactly one answer, even when a session is replaced
    // while the alert is open or its dismissal is still animating.
    private func finishConfirmation(_ alert: UIAlertController?, accepted: Bool) {
        guard let alert, alert === confirmation else { return }
        let complete = reply
        confirmation = nil
        reply = nil
        complete?(accepted)
    }

    private func cancelConfirmation() {
        guard let alert = confirmation else { return }
        alert.dismiss(animated: false)
        finishConfirmation(alert, accepted: false)
    }

    fileprivate func exportFile(_ message: WKScriptMessage) {
        guard trusted(message.frameInfo), let body = message.body as? [String: String],
              let name = body["name"], let content = body["content"] else { return }
        clearExport()
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let file = folder.appendingPathComponent(name)
        do {
            guard let data = DashboardPolicy.payload(name: name, content: content) else {
                throw CocoaError(.fileWriteInvalidFileName)
            }
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
            temporaryFolder = folder
            try data.write(to: file, options: [.atomic, .completeFileProtection])
            let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
            picker.delegate = self
            present(picker, animated: true)
        } catch {
            clearExport()
            let alert = UIAlertController(title: "WiFi Test", message: String(localized: "Could not export this file."),
                                          preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: String(localized: "OK"), style: .default))
            present(alert, animated: true)
        }
    }

    private func clearExport() {
        if let temporaryFolder { try? FileManager.default.removeItem(at: temporaryFolder) }
        temporaryFolder = nil
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { clearExport() }
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { clearExport() }
}
