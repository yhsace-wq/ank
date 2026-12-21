import Foundation
import FamilyControls
import ManagedSettings
import DeviceActivity

/// Shared between the app and its extensions (via the App Group).
/// Holds which apps are locked, applies the Screen Time shield, and handles timed unlocks.
enum BlockStore {
    static let appGroup: String = {
        // Set by the build from Config.xcconfig (APP_GROUP), read from Info.plist.
        (Bundle.main.object(forInfoDictionaryKey: "StudyGateAppGroup") as? String) ?? "group.studygate"
    }()

    static var defaults: UserDefaults { UserDefaults(suiteName: appGroup) ?? .standard }

    static let store = ManagedSettingsStore(named: .init("studygate"))
    static let relockActivity = DeviceActivityName("studygate.relock")

    private enum Key {
        static let selection = "selection"
        static let enabled = "enabled"
        static let unlockedUntil = "unlockedUntil"
        static let unlockMinutes = "unlockMinutes"
    }

    // MARK: Settings

    static var selection: FamilyActivitySelection {
        get {
            guard let data = defaults.data(forKey: Key.selection),
                  let sel = try? JSONDecoder().decode(FamilyActivitySelection.self, from: data) else {
                return FamilyActivitySelection()
            }
            return sel
        }
        set {
            defaults.set(try? JSONEncoder().encode(newValue), forKey: Key.selection)
        }
    }

    static var isEnabled: Bool {
        get { defaults.bool(forKey: Key.enabled) }
        set { defaults.set(newValue, forKey: Key.enabled) }
    }

    static var unlockMinutes: Int {
        get { max(1, defaults.integer(forKey: Key.unlockMinutes) == 0 ? 5 : defaults.integer(forKey: Key.unlockMinutes)) }
        set { defaults.set(newValue, forKey: Key.unlockMinutes) }
    }

    static var unlockedUntil: Date? {
        get {
            let t = defaults.double(forKey: Key.unlockedUntil)
            return t > 0 ? Date(timeIntervalSince1970: t) : nil
        }
        set { defaults.set(newValue?.timeIntervalSince1970 ?? 0, forKey: Key.unlockedUntil) }
    }

    static var isTemporarilyUnlocked: Bool {
        if let until = unlockedUntil, until > Date() { return true }
        return false
    }

    static var lockedItemCount: Int {
        let s = selection
        return s.applicationTokens.count + s.categoryTokens.count + s.webDomainTokens.count
    }

    // MARK: Shield

    /// Put the shield on (or take it off) to match the current settings.
    static func refresh() {
        if isEnabled && !isTemporarilyUnlocked {
            applyShield()
        } else {
            clearShield()
        }
    }

    static func applyShield() {
        let s = selection
        store.shield.applications = s.applicationTokens.isEmpty ? nil : s.applicationTokens
        store.shield.applicationCategories = s.categoryTokens.isEmpty ? nil : .specific(s.categoryTokens)
        store.shield.webDomains = s.webDomainTokens.isEmpty ? nil : s.webDomainTokens
        store.shield.webDomainCategories = s.categoryTokens.isEmpty ? nil : .specific(s.categoryTokens)
    }

    static func clearShield() {
        store.shield.applications = nil
        store.shield.applicationCategories = nil
        store.shield.webDomains = nil
        store.shield.webDomainCategories = nil
    }

    // MARK: Timed unlock

    /// Lift the shield for `minutes`, then let the monitor extension put it back.
    static func unlock(minutes: Int) {
        let until = Date().addingTimeInterval(TimeInterval(minutes * 60))
        unlockedUntil = until
        clearShield()
        scheduleRelock(at: until)
    }

    static func scheduleRelock(at end: Date) {
        let center = DeviceActivityCenter()
        center.stopMonitoring([relockActivity])
        // Schedules must be at least 15 minutes long, so start the window in the past
        // and end it at the relock time; intervalDidEnd fires when the unlock expires.
        let start = min(Date(), end.addingTimeInterval(-15 * 60 - 30))
        let cal = Calendar.current
        let comps: Set<Calendar.Component> = [.year, .month, .day, .hour, .minute, .second]
        let schedule = DeviceActivitySchedule(
            intervalStart: cal.dateComponents(comps, from: start),
            intervalEnd: cal.dateComponents(comps, from: end),
            repeats: false
        )
        do {
            try center.startMonitoring(relockActivity, during: schedule)
        } catch {
            NSLog("StudyGate: could not schedule relock: \(error)")
        }
    }

    /// Called by the monitor extension when the unlock window ends.
    static func relockIfExpired() {
        if !isTemporarilyUnlocked {
            unlockedUntil = nil
            refresh()
        }
    }
}
