import Foundation

enum CaptureBuild {
    #if FN_STAGING
    static let voiceService = "FrictionlessNotes.staging.voice"
    static let syncPreference = "staging.syncNewVoice"
    static let queue = "StagingVoiceQueue"
    #else
    static let voiceService = "FrictionlessNotes.voice"
    static let syncPreference = "syncNewVoice"
    static let queue = "VoiceQueue"
    #endif

    static func permits(_ project: String, pinned: String?) -> Bool {
        #if FN_STAGING
        return project == pinned && project.range(of: #"^[a-z0-9]{20}$"#, options: .regularExpression) != nil
        #else
        return true
        #endif
    }

    static func loweredStop(steep: Bool, still: Bool) -> Bool {
        #if FN_STAGING
        // A stationary portrait hold and a lowered phone can have identical gravity.
        return false
        #else
        return steep && still
        #endif
    }
}
