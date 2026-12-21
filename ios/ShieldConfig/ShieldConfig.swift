import ManagedSettings
import ManagedSettingsUI
import UIKit

/// The screen iOS shows instead of a locked app.
final class ShieldConfig: ShieldConfigurationDataSource {
    private func make(_ name: String?) -> ShieldConfiguration {
        let appName = name ?? "this app"
        return ShieldConfiguration(
            backgroundBlurStyle: .systemUltraThinMaterialDark,
            backgroundColor: UIColor(red: 0.06, green: 0.07, blue: 0.08, alpha: 0.85),
            icon: UIImage(systemName: "lock.fill"),
            title: ShieldConfiguration.Label(text: "Answer a card first", color: .white),
            subtitle: ShieldConfiguration.Label(text: "One quick Anki card opens \(appName) for a few minutes.", color: .lightGray),
            primaryButtonLabel: ShieldConfiguration.Label(text: "Answer a card", color: .white),
            primaryButtonBackgroundColor: UIColor(red: 0.49, green: 0.61, blue: 1.0, alpha: 1),
            secondaryButtonLabel: ShieldConfiguration.Label(text: "Not now", color: .lightGray)
        )
    }

    override func configuration(shielding application: Application) -> ShieldConfiguration {
        make(application.localizedDisplayName)
    }

    override func configuration(shielding application: Application, in category: ActivityCategory) -> ShieldConfiguration {
        make(application.localizedDisplayName)
    }

    override func configuration(shielding webDomain: WebDomain) -> ShieldConfiguration {
        make(webDomain.domain)
    }

    override func configuration(shielding webDomain: WebDomain, in category: ActivityCategory) -> ShieldConfiguration {
        make(webDomain.domain)
    }
}
