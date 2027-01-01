import Foundation
import Security
import SwiftUI

/// A dedicated voice credential, entered once on the phone. Never accept an
/// arbitrary endpoint, a redirect, or a key in the shortcut itself.
struct VoiceHub: Codable {
    let project: String
    let token: String

    private static var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: CaptureBuild.voiceService,
         kSecAttrAccount as String: "hub"]
    }

    private var permitted: Bool {
        CaptureBuild.permits(project, pinned: Bundle.main.object(forInfoDictionaryKey: "TestHubReference") as? String)
    }

    static func load() -> VoiceHub? {
        var request = query
        request[kSecReturnData as String] = true
        var value: CFTypeRef?
        guard SecItemCopyMatching(request as CFDictionary, &value) == errSecSuccess,
              let bytes = value as? Data else { return nil }
        guard let hub = try? JSONDecoder().decode(Self.self, from: bytes), hub.permitted else { return nil }
        return hub
    }

    func save() throws {
        guard permitted, project.range(of: #"^[a-z0-9]{20}$"#, options: .regularExpression) != nil,
              token.range(of: #"^fpm_siri_[a-f0-9]{48}$"#, options: .regularExpression) != nil,
              Self.load().map({ $0.project == project }) ?? true else { throw URLError(.badURL) }
        let attributes: [String: Any] = [
            kSecValueData as String: try JSONEncoder().encode(self),
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        ]
        let status = SecItemUpdate(Self.query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            let item = Self.query.merging(attributes) { _, new in new }
            guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw URLError(.cannotCreateFile) }
        } else if status != errSecSuccess { throw URLError(.cannotWriteToFile) }
    }

    func send(_ body: Data) async throws -> Data {
        guard permitted, let url = URL(string: "https://\(project).supabase.co/functions/v1/mcp/voice") else {
            throw URLError(.badURL)
        }
        var request = URLRequest(url: url, timeoutInterval: 20)
        request.httpMethod = "POST"
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let session = URLSession(configuration: .ephemeral)
        defer { session.finishTasksAndInvalidate() }
        let (data, response) = try await session.data(for: request, delegate: NoRedirect())
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return data
    }
}

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask,
                                willPerformHTTPRedirection response: HTTPURLResponse,
                                newRequest request: URLRequest,
                                completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

struct VoiceHubSettings: View {
    @Environment(CaptureStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var project = VoiceHub.load()?.project ?? ""
    @State private var token = ""
    @State private var error = false

    var body: some View {
        NavigationStack {
            Form {
                #if FN_STAGING
                Text("FN Staging · Only the test hub specified at build time is allowed. A blank setting disables sync.")
                #endif
                Section("Personal hub") {
                    TextField("Supabase project reference", text: $project)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    SecureField("Dedicated voice token", text: $token)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    Text("Sync sends new microphone transcripts and retries pending ones. Keep patient information, confidential material and credentials out.")
                    if error { Text("Check the project and token. Could not save to Keychain.") }
                    Button("Enable transcript sync") {
                        do {
                            try VoiceHub(project: project.trimmingCharacters(in: .whitespacesAndNewlines),
                                         token: token.trimmingCharacters(in: .whitespacesAndNewlines)).save()
                            store.voiceSyncEnabled = true
                            store.syncVoice()
                            dismiss()
                        } catch { error = true }
                    }
                    if store.voiceSyncEnabled {
                        Button("Pause sync and keep new recordings local") {
                            store.voiceSyncEnabled = false
                            store.syncStatus = nil
                            dismiss()
                        }
                    } else if VoiceHub.load() != nil {
                        Button("Resume with saved token") {
                            store.voiceSyncEnabled = true
                            store.syncVoice()
                            dismiss()
                        }
                    }
                }
            }
            .navigationTitle("Voice capture")
            .toolbar { Button("Close") { dismiss() } }
        }
    }
}
