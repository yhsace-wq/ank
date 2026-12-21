import SwiftUI
import UserNotifications

@main
struct StudyGateApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
    @StateObject private var state = AppState.shared
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(state)
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active {
                        // Backup for the relock timer: re-shield whenever the app comes forward.
                        BlockStore.relockIfExpired()
                    }
                }
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    // Tapping the "Answer a card" notification opens the gate.
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        if response.notification.request.content.userInfo["route"] as? String == "gate" {
            await MainActor.run { AppState.shared.openGate() }
        }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner]
    }
}

@MainActor
final class AppState: ObservableObject {
    static let shared = AppState()
    /// Bumped to ask the web view to show the gate.
    @Published var gateRequest = 0
    @Published var showLockSettings = false

    func openGate() { gateRequest += 1 }
}
