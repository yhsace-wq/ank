import SwiftUI
import FamilyControls
import UserNotifications

/// Native screen: allow Screen Time, pick apps, turn the lock on.
struct LockSettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var center = AuthorizationCenter.shared
    @State private var selection = BlockStore.selection
    @State private var enabled = BlockStore.isEnabled
    @State private var pickerShown = false
    @State private var error: String?

    private var authorized: Bool { center.authorizationStatus == .approved }

    var body: some View {
        NavigationStack {
            Form {
                if !authorized {
                    Section {
                        Text("Study Gate uses Screen Time to lock the apps you choose. Nothing leaves your phone.")
                        Button("Allow Screen Time access") { Task { await requestAccess() } }
                            .bold()
                    } header: { Text("Step 1") }
                }

                Section {
                    Button {
                        pickerShown = true
                    } label: {
                        HStack {
                            Text("Choose apps to lock")
                            Spacer()
                            Text(summary).foregroundStyle(.secondary)
                        }
                    }
                    .disabled(!authorized)
                } header: { Text(authorized ? "Apps" : "Step 2") }

                Section {
                    Toggle("Lock is on", isOn: $enabled)
                        .disabled(!authorized || BlockStore.lockedItemCount == 0)
                        .onChange(of: enabled) { _, on in
                            BlockStore.isEnabled = on
                            if on { BlockStore.unlockedUntil = nil }
                            BlockStore.refresh()
                        }
                    if BlockStore.isTemporarilyUnlocked, let until = BlockStore.unlockedUntil {
                        Text("Unlocked until \(until.formatted(date: .omitted, time: .shortened))")
                            .foregroundStyle(.secondary)
                    }
                } footer: {
                    Text("When you open a locked app, tap “Answer a card”, then tap the notification. One right answer opens your apps for the unlock length set in Settings.")
                }

                if let error { Section { Text(error).foregroundStyle(.red) } }
            }
            .navigationTitle("App lock")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .familyActivityPicker(isPresented: $pickerShown, selection: $selection)
            .onChange(of: selection) { _, new in
                BlockStore.selection = new
                if BlockStore.lockedItemCount > 0 && !enabled { enabled = true }
                BlockStore.refresh()
            }
        }
    }

    private var summary: String {
        let n = BlockStore.lockedItemCount
        return n == 0 ? "None" : "\(n) selected"
    }

    private func requestAccess() async {
        do {
            try await center.requestAuthorization(for: .individual)
            _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])
        } catch {
            self.error = "Screen Time access wasn't granted: \(error.localizedDescription)"
        }
    }
}
