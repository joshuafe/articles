import Foundation
import Testing
import PlanCore

@MainActor
@Test func voiceRecovery() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let id = try VoiceJournal(root: root).commit([0.25, -0.5], sync: true)
    let journal = VoiceJournal(root: root)
    var rows = [UUID: String]()
    do {
        try await journal.recover(transcribe: { samples in
            #expect(samples == [0.25, -0.5])
            return ""
        }, insertOnce: { _ in Issue.record("empty ASR saved") })
        Issue.record("expected ASR failure")
    } catch VoiceJournal.Failure.invalidAudio {}
    do {
        try await journal.recover(transcribe: { _ in "Idea: cobalt" }, insertOnce: {
            rows[$0.id] = $0.text
            throw CocoaError(.fileWriteUnknown)
        })
        Issue.record("expected interrupted insert")
    } catch is CocoaError {}
    try await VoiceJournal(root: root).recover(transcribe: { _ in "changed" }, insertOnce: { rows[$0.id] = $0.text })
    #expect(rows == [id: "Idea: cobalt"])
    try journal.commit([1], sync: false)
    try await journal.recover(transcribe: { _ in "private" }, insertOnce: { rows[$0.id] = $0.text })
    #expect(rows.count == 2)
    var calls = 0
    for attempt in 0...3 {
        do {
            try await VoiceJournal(root: root).drain { data in
                calls += 1
                let decoder = JSONDecoder()
                decoder.dateDecodingStrategy = .iso8601
                let entry = try decoder.decode(VoiceJournal.Entry.self, from: data)
                #expect(entry.id == id && entry.text == "Idea: cobalt")
                if attempt == 0 { throw URLError(.notConnectedToInternet) }
                return Data(#"{"id":"\#(attempt == 1 ? UUID() : id)","memory":"memory:\#(UUID())"}"#.utf8)
            }
            #expect(attempt >= 2)
        } catch { #expect(attempt < 2) }
    }
    #expect(calls == 3)
}
