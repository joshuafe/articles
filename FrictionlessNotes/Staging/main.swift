import Foundation

let test = "abcdefghijklmnopqrst"
#if FN_STAGING
precondition(CaptureBuild.permits(test, pinned: test))
precondition(!CaptureBuild.permits(test, pinned: nil))
precondition(!CaptureBuild.permits(test, pinned: "different"))
precondition(!CaptureBuild.permits("", pinned: ""))
precondition(CaptureBuild.voiceService != "FrictionlessNotes.voice")
precondition(CaptureBuild.syncPreference != "syncNewVoice")
precondition(CaptureBuild.queue != "VoiceQueue")
// Simulated portrait hold at the endpointer's 10 Hz cadence.
for _ in 0..<80 { precondition(!CaptureBuild.loweredStop(steep: true, still: true)) }
print("Staging isolation and portrait pause passed")
#else
precondition(CaptureBuild.voiceService == "FrictionlessNotes.voice")
precondition(CaptureBuild.syncPreference == "syncNewVoice")
precondition(CaptureBuild.queue == "VoiceQueue")
precondition(CaptureBuild.permits(test, pinned: nil))
precondition(CaptureBuild.loweredStop(steep: true, still: true))
precondition(!CaptureBuild.loweredStop(steep: true, still: false))
print("Production defaults passed")
#endif
