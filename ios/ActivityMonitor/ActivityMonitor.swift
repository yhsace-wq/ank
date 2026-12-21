import DeviceActivity
import Foundation

/// Wakes up when a timed unlock ends and puts the shield back.
final class ActivityMonitor: DeviceActivityMonitor {
    override func intervalDidEnd(for activity: DeviceActivityName) {
        super.intervalDidEnd(for: activity)
        if activity == BlockStore.relockActivity {
            BlockStore.relockIfExpired()
        }
    }

    override func intervalDidStart(for activity: DeviceActivityName) {
        super.intervalDidStart(for: activity)
        // If the device was asleep through the end, catch up on wake.
        if activity == BlockStore.relockActivity, !BlockStore.isTemporarilyUnlocked {
            BlockStore.relockIfExpired()
        }
    }
}
