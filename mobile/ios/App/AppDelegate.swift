import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func applicationWillTerminate(_ application: UIApplication) {
        WiFiStop()
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private let panel = DashboardController()

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
               options connectionOptions: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        window.rootViewController = panel
        window.overrideUserInterfaceStyle = .dark
        window.makeKeyAndVisible()
        self.window = window
        receive(connectionOptions.urlContexts)
    }

    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        receive(contexts)
    }

    private func receive(_ contexts: Set<UIOpenURLContext>) {
        guard contexts.count == 1, let raw = contexts.first?.url.absoluteString,
              let target = ConnectionLink(raw) else { return }
        panel.receive(target)
    }

    func sceneWillEnterForeground(_ scene: UIScene) { panel.enter() }
    func sceneDidEnterBackground(_ scene: UIScene) { panel.leave() }
    func sceneDidDisconnect(_ scene: UIScene) { panel.close() }
}
