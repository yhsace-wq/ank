import ManagedSettings
import UserNotifications

/// Handles the shield's buttons. iOS doesn't let a shield open the main app directly,
/// so "Answer a card" posts a notification; tapping it opens Study Gate on a question.
final class ShieldActionHandler: ShieldActionDelegate {
    private func notify() {
        let content = UNMutableNotificationContent()
        content.title = "Answer a card to unlock"
        content.body = "Tap here, answer one card, and you're in."
        content.sound = nil
        content.userInfo = ["route": "gate"]
        let request = UNNotificationRequest(identifier: "studygate.unlock", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(request)
    }

    private func handle(_ action: ManagedSettings.ShieldAction, _ completion: @escaping (ShieldActionResponse) -> Void) {
        switch action {
        case .primaryButtonPressed:
            notify()
            completion(.defer)
        case .secondaryButtonPressed:
            completion(.close)
        @unknown default:
            completion(.close)
        }
    }

    override func handle(action: ManagedSettings.ShieldAction, for application: ApplicationToken, completionHandler: @escaping (ShieldActionResponse) -> Void) {
        handle(action, completionHandler)
    }

    override func handle(action: ManagedSettings.ShieldAction, for webDomain: WebDomainToken, completionHandler: @escaping (ShieldActionResponse) -> Void) {
        handle(action, completionHandler)
    }

    override func handle(action: ManagedSettings.ShieldAction, for category: ActivityCategoryToken, completionHandler: @escaping (ShieldActionResponse) -> Void) {
        handle(action, completionHandler)
    }
}
