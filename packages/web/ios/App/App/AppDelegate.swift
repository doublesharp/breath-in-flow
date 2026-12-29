import UIKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        return true
    }

    // Returning true at launch lets UIKit deliver both cold and warm quick actions here.
    func application(_ application: UIApplication, performActionFor shortcutItem: UIApplicationShortcutItem,
                     completionHandler: @escaping (Bool) -> Void) {
        let action: String
        switch shortcutItem.type {
        case "com.breathinflow.app.three": action = "three"
        case "com.breathinflow.app.favorite": action = "favorite"
        default: completionHandler(false); return
        }
        guard let url = URL(string: "breathinflow://practice/" + action) else {
            completionHandler(false)
            return
        }
        completionHandler(self.application(application, open: url, options: [:]))
    }

    private func returnToAppIfShowingPrivacyPolicy() {
        guard let bridgeVC = window?.rootViewController as? CAPBridgeViewController,
              let webView = bridgeVC.webView,
              webView.url?.lastPathComponent == "privacy.html",
              let serverURL = bridgeVC.bridge?.config.serverURL else {
            return
        }
        webView.load(URLRequest(url: serverURL))
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        let handled = ApplicationDelegateProxy.shared.application(app, open: url, options: options)
        if url.scheme == "breathinflow" {
            returnToAppIfShowingPrivacyPolicy()
        }
        return handled
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }
}
