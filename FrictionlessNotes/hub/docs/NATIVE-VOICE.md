# FrictionlessNotes from the Action Button

Use the existing app on an unlocked iPhone. The shortcut opens the app. It
doesn't record audio, store a token, ask a question or pick a list.

## Install a separate copy for testing

**Do not run the original FrictionlessNotes scheme, delete an app, or accept a replacement prompt.** Use a Mac with Xcode 26 compatible with your phone. The test build uses the same artwork. Look for the label **FN Staging**.

1. Open Terminal on the Mac. In a folder without an existing FNReview directory, paste these two lines.

   ```sh
   git clone --depth 1 --branch codex/voice-outbox-recovery https://github.com/joshuafe/articles.git FNReview
   open FNReview/FrictionlessNotes/FrictionlessNotes.xcodeproj
   ```

2. Let Xcode resolve packages. Connect the unlocked phone with a cable, trust the Mac if asked and enable Developer Mode if prompted. In Xcode → Settings → Accounts, sign in with your Apple Account if needed.
3. Click the blue project in the left sidebar. Under **Targets** select **FrictionlessNotes Staging**. In Signing & Capabilities keep automatic signing on and select your team for this target only. If Xcode shows **Personal Team**, its provisioning profile expires seven days after issuance. Rebuild and run the same staging identity again when it expires. No purchase is needed for this check. [Apple account limits](https://developer.apple.com/help/account/basics/about-your-developer-account/) and [running on a device](https://developer.apple.com/documentation/xcode/running-your-app-on-simulated-or-physical-devices).
4. Confirm **JAF.FrictionlessNotes.staging** under Bundle Identifier. If unavailable, choose a unique identifier ending in .staging for this target only. Never use **JAF.FrictionlessNotes**. The staging target uses its own provisioning profile, app container, SwiftData store, preferences, queue and default Keychain access group. No shared entitlements are needed. [Apple bundle IDs](https://developer.apple.com/documentation/bundleresources/information-property-list/cfbundleidentifier) and [Keychain groups](https://developer.apple.com/documentation/xcode/configuring-keychain-sharing).
5. In the top toolbar select the **FrictionlessNotes Staging** scheme and your phone. Recheck both before pressing Command-R. If the scheme is missing or the identifier is wrong, stop. On Wi-Fi, allow microphone access and wait for model downloads. Staging omits the optional local GemmaModel folder and uses the existing download fallback. Leave the hub unset.
6. **Coexistence gate** — go to the Home Screen or App Library. Verify two separate apps, the original FrictionlessNotes and FN Staging. Open FN Staging alone. Verify its staging label, an independent empty ledger on first install and **local only**. If either icon is missing, the builds are indistinguishable, or old notes appear, stop before configuring a shortcut or sync. No uninstall is required.
7. In Shortcuts tap + → Add Action → Open App → App → **FN Staging**. Name the shortcut **Test FN Staging** and run it once to verify the staging label. In Settings → Action Button select Shortcut → Choose a Shortcut → Test FN Staging. [Apple Action Button setup](https://support.apple.com/guide/shortcuts/run-shortcuts-with-the-action-button-apdfea15680b/ios).

## Offline device acceptance script

Finish downloads first. Disconnect from Xcode and enable Airplane Mode with Wi-Fi off. Keep sync off. Use fictional content only. Note the starting number of source captures before each run. Eight seconds is a test input, not a timeout.

Run the following twice. For **warm launch**, leave FN Staging open in the app switcher and go Home. For **unlocked cold launch**, swipe only FN Staging away in the app switcher and keep the phone unlocked. Do not delete it.

1. Hold the Action Button. Unlock if prompted. Confirm **FN Staging · listening** and **local only**. Speak immediately when ready to check the first words.
2. Say “First, move the blue folder,” then silently count to eight. Hold the phone upright with the screen facing you. Keep the proximity sensor uncovered. The field may dim. Expect no stop haptic or saved row during this pause.
3. Say “Second, measure the planter,” then explicitly tap the live listening field once to stop. Expect exactly one successful stop haptic. The existing stop pattern is one pair of soft pulses. The rigid start pulse and any later filing feedback are separate.
4. After the stop pattern, close FN Staging from the app switcher and reopen it offline. Wait for recovery. Open the new source → **details +** → **heard**. Expect exactly one new source containing both phrases in order, including “First” and “Second”. Check the original transcript even if filing produced several items. Reopen again and confirm no duplicate.
5. Record warm and cold results separately, including any clipped words, early stop, missing haptic or missing source. Treat any of these as a failed run. Separately confirm pocket stop with a new fictional sentence. Staging ignores the steep-and-still shortcut because upright reading can look identical. Tap, pocket, face-down, background and the long silence cap remain. Production retains its existing motion policy.

## Stage sync separately

Only after both icons coexist and offline tests pass, use an isolated staging copy of the existing memory hub with the migrations
in [MEMORY.md](MEMORY.md). This change requires only a reviewed **mcp** edge
bundle, no schema change. Run `sh scripts/check.sh` from hub with Deno 2,
Node, npm, esbuild and Python available. Stage dist/mcp.js using the existing
handler-managed authentication. Keep the previous bundle for rollback.
An older deployment won't acknowledge the new route. Leave sync off until
the owner has reviewed the staging results and authorized rollout.

Leave sync disabled unless a separate synthetic test hub is ready. In Xcode select only the FrictionlessNotes Staging target → Build Settings → + → Add User-Defined Setting. Name it FN_TEST_HUB and set it to the separate test project’s 20-character reference. Never use the personal hub. Leave the local project edit uncommitted. Rebuild with the same staging scheme, verify both icons again and reconnect Wi-Fi. A blank pin blocks configuration and delivery. The reference is an allowlist, not a credential or an automatic check of the hub’s contents.

Issue a dedicated staging-only siri/voice token in the owner's private editor using the
existing setup guide and a unique device label. Long-press the date line,
enter the 20-character project reference and paste the bearer value directly
into the secure field. Enable sync. This stores credentials in device-only
Keychain. Enabling saves configuration locally. Verify delivery separately.
Use a separate test install for staging because a saved installation is bound
to one project. Never place keys in a shortcut, log, chat or source file.
A voice credential can read the owner's ledger. Keep patient information,
confidential material and secrets out of microphone range.

Only new phone microphone captures made with sync enabled are queued. Pause
keeps new audio local and leaves pending deliveries for resume. An in-flight
request may finish. Drain before rotating keys because request keys are scoped
to a credential. Reconcile uncertain receipts before using another credential.

## Additional staging checks

* With staging sync now enabled and airplane mode on, open via the button. Try a thinking
  pause, pocket, tap, background, call interruption and two rapid captures.
  Confirm one stop haptic per successful journal write. Force-quit immediately
  **after** the haptic and reopen. Verify one local source per stop, even if
  final transcription was interrupted. Test denied mic access and low storage.
* The protected mono Float32 journal is written synchronously at stop. Audio
  is temporary until transcription, SwiftData save and any pending delivery
  file succeed. A failed ASR retains audio. Tap the retry line after recovery.
  Force-quit before stop or a failed disk write can lose unsaved samples.
  No background microphone, locked launch or background delivery guarantee.
* Reconnect and reopen. Pending transcripts retry at launch, on activation,
  after recovery and every minute while active after a failed send. The app
  removes a pending file only for HTTP 200 with matching UUID and memory ID.
  Confirm in staging via search and fetch, including after a lost response.
  Pause and restore the previous edge bundle to roll back without deleting files.
* POST /functions/v1/mcp/voice accepts only id (UUID), capturedAt (UTC ISO
  seconds) and text. The server saves the original as user_statement, then
  links bounded rule-based English annotations via the source memory locator.
  Unique full project names of at least three characters match active projects.
  New projects and uncertain speech are review notes. Ideas are indexed as ideas.
  Explicit first-person tasks use the annotation UUID as the inbox primary key.
  Task source_capture_id is the phone UUID and source_action_id the annotation.
  Dates remain review text. No target approval, calendar write or external action.
* Verify the example produces a linked idea and one undated task. Try “Maybe
  I need to check Orchard tomorrow?” and “New project Moonbase” and check no
  new task or project. Verify an independent second utterance gets a new UUID.
  The existing on-device receipts remain local. Corrections, undo, check-offs,
  typed entries and CarPlay do not sync through this one-way route.

## Contextual filing without a project name

The phone saves before transcription. On later delivery, the handler stores
the original before retrieving context. The phone waits for acknowledgement
in its retry queue and the user can continue capturing. No always-running
worker is required. If enrichment fails, the next delivery reuses the original
and any annotations already written. This is one-way filing.

An exact, unique active project name wins. Otherwise, the resolver compares
each part against active project names, goals and narratives, plus up to 64
recent current non-Siri memories from the existing fpm_records view. A small
English vocabulary maps terms such as watering to irrigation and saplings to
seedlings. A match requires three distinct overlapping terms, including at
least one in the project profile and two in one linked note. A competing
candidate within one point sends the item to review. Only bounded excerpts
are compared. Older context or language outside the vocabulary may be missed.

Search for **Review project** and fetch the annotation for candidate IDs.
A contextual link cites the project and supporting memory IDs in the annotation
and keeps the original memory ID as its locator. No candidate wins a tie.
A clear task with no project evidence can still land in the unassigned inbox.
The bundled handler test uses two synthetic projects to check how a second
equally plausible project affects a new capture and a replay.

The deployed code path in this branch uses deterministic matching only.
The hub planner schedules known work. The native Gemma and Apple models run
on the phone and have no server endpoint here. The optional Advisor argument
to handleVoice is tested with synthetic functions. To enable it in future,
provide an approved, time-limited server adapter at the MCP dispatch site
with permission to process the statement and matched terms. It may return
only intent (Idea, Reference or review), project and note IDs. Suggestions
remain review text. The adapter cannot select unsupported evidence, authorize
a task, set dates, or resolve a tie. No raw retrieved prose or write tools
are passed to it. No model service, new secret or inference is required.
