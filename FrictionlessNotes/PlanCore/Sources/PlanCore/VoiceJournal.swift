import Foundation

/// Only a finalized microphone utterance enters this journal. No ASR, model
/// download or network operation is on the synchronous commit path.
public struct VoiceJournal {
    public struct Entry: Codable, Sendable {
        public let id: UUID
        public let capturedAt: Date
        public let text: String
    }

    public struct Receipt: Decodable {
        let id: UUID
        let memory: String
    }

    public enum Failure: Error { case invalidAudio, unconfirmed }

    private let root: URL
    public init(root: URL) { self.root = root }

    private func files(_ suffix: String) throws -> [URL] {
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        return try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)
            .filter { $0.pathExtension == suffix }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
    }

    private func write(_ bytes: Data, to url: URL) throws {
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        #if os(iOS)
        try bytes.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try bytes.write(to: url, options: .atomic)
        #endif
    }

    @discardableResult
    public func commit(_ samples: [Float], sync: Bool, now: Date = .now) throws -> UUID {
        guard !samples.isEmpty else { throw Failure.invalidAudio }
        let id = UUID()
        let name = "\(Int64(now.timeIntervalSince1970 * 1000))_\(id)_\(sync ? "send" : "local").pcm"
        try samples.withUnsafeBytes { try write(Data($0), to: root.appendingPathComponent(name)) }
        return id
    }

    /// The caller serializes recovery. Freeze the original ASR output before
    /// SwiftData insert. A crash between stages reuses the same ID and text.
    @MainActor
    public func recover(transcribe: ([Float]) async -> String,
                        insertOnce: (Entry) throws -> Void) async throws {
        var failure: Error?
        for audio in try files("pcm") {
            do {
                let stem = audio.deletingPathExtension()
                let parts = stem.lastPathComponent.split(separator: "_")
                guard parts.count == 3, let ms = Int64(parts[0]),
                      let id = UUID(uuidString: String(parts[1])) else { throw Failure.invalidAudio }
                let draft = stem.appendingPathExtension("draft")
                let entry: Entry
                if FileManager.default.fileExists(atPath: draft.path) {
                    entry = try JSONDecoder().decode(Entry.self, from: Data(contentsOf: draft))
                } else {
                    let bytes = try Data(contentsOf: audio)
                    guard bytes.count.isMultiple(of: MemoryLayout<Float>.stride) else { throw Failure.invalidAudio }
                    var samples = [Float](repeating: 0, count: bytes.count / MemoryLayout<Float>.stride)
                    _ = samples.withUnsafeMutableBytes { bytes.copyBytes(to: $0) }
                    let text = await transcribe(samples).trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !text.isEmpty else { throw Failure.invalidAudio }
                    entry = Entry(id: id, capturedAt: Date(timeIntervalSince1970: Double(ms) / 1000), text: text)
                    try write(JSONEncoder().encode(entry), to: draft)
                }
                guard entry.id == id else { throw Failure.invalidAudio }
                try insertOnce(entry)
                // A pending file becomes visible only after the local save.
                if parts[2] == "send" {
                    try write(JSONEncoder().encode(entry), to: stem.appendingPathExtension("pending"))
                }
                try FileManager.default.removeItem(at: audio)
                try FileManager.default.removeItem(at: draft)
            } catch { failure = error }
        }
        if let failure { throw failure }
    }

    @MainActor
    public func drain(send: (Data) async throws -> Data) async throws {
        var failure: Error?
        for url in try files("pending") {
            do {
                let entry = try JSONDecoder().decode(Entry.self, from: Data(contentsOf: url))
                let encoder = JSONEncoder()
                encoder.dateEncodingStrategy = .iso8601
                let reply = try await send(encoder.encode(entry))
                let receipt = try JSONDecoder().decode(Receipt.self, from: reply)
                guard receipt.id == entry.id, receipt.memory.hasPrefix("memory:"),
                      UUID(uuidString: String(receipt.memory.dropFirst(7))) != nil else { throw Failure.unconfirmed }
                try FileManager.default.removeItem(at: url)
            } catch { failure = error }
        }
        if let failure { throw failure }
    }
}
