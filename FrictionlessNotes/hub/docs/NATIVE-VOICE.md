# FrictionlessNotes from the Action Button

Use the existing app on an unlocked iPhone. The shortcut opens the app. It
doesn't record audio, store a token, ask a question or pick a list.

## Install and try locally

1. On a Mac with Xcode 26 and the iOS SDK, check out the review branch.
   Open `FrictionlessNotes/FrictionlessNotes.xcodeproj`, resolve Swift packages
   (including local PlanCore), select the FrictionlessNotes scheme and the
   connected phone. Keep the existing team, signing identity and bundle ID for
   an in-place update. Back up before testing and keep the installed app.
2. Run from Xcode. Allow the mic and let the first model download finish on
   Wi-Fi. Wait for the listening horizon. The phone can capture without a hub.
3. In Shortcuts create **Open FrictionlessNotes** with one **Open App** action
   pointing to FrictionlessNotes. Run once. In Settings → Action Button choose
   Shortcut and select it. Return to Home with the mic unmuted before leaving.
4. Press and hold the Action Button. Unlock if prompted. Once listening, say
   “Idea: Orchard shade. I need to measure Orchard beds due Friday.” Pause,
   then put the phone face down or in a pocket. A tap or backgrounding also
   ends capture. Silence alone normally allows thinking time.

## Stage sync separately

Use an isolated staging copy of the existing memory hub with the migrations
in [MEMORY.md](MEMORY.md). This change requires only a reviewed **mcp** edge
bundle, no schema change. Run `sh scripts/check.sh` from hub with Deno 2,
Node, npm, esbuild and Python available. Stage dist/mcp.js using the existing
handler-managed authentication. Keep the previous bundle for rollback.
An older deployment won't acknowledge the new route. Leave sync off until
the owner has reviewed the staging results and authorized rollout.

Issue a dedicated siri/voice token in the owner's private editor using the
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

## Recovery and device acceptance

* With models staged and airplane mode on, open via the button. Try a thinking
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
