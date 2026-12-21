import SwiftUI

struct RootView: View {
    @EnvironmentObject var state: AppState

    var body: some View {
        StudyWebView(gateRequest: state.gateRequest)
            .ignoresSafeArea(.container, edges: .bottom)
            .background(Color(red: 0.06, green: 0.07, blue: 0.08).ignoresSafeArea())
            .sheet(isPresented: $state.showLockSettings) {
                LockSettingsView()
            }
            .task {
                if !BlockStore.isEnabled && BlockStore.lockedItemCount == 0 {
                    // First launch: go straight to choosing apps.
                    try? await Task.sleep(for: .seconds(0.8))
                    state.showLockSettings = true
                }
            }
    }
}
