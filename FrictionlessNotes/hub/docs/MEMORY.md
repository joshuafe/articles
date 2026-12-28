# Enable indexed memory on the existing hub

**One owner, one ledger.** A credential can read personal and academic material across the hub. A project filter narrows a query and provides no permission boundary. Keep patient records, confidential institutional material, passwords and private links out. Connected assistants receive the records they retrieve. A connector can only retrieve or save information when its client invokes a tool.

## Stage the upgrade

1. Check that the selected Supabase project really is the existing `frictionless-pm` hub. Review its migration history and save the current MCP function source, deployment settings and a restorable database backup. For a local Mac check, run `python3 scripts/doctor.py`. Its public health request checks the deployed server version only. Add `--offline` to skip the request.
2. Run `sh scripts/check.sh` from `hub/`. The local harness uses synthetic records. Check staging too if available. For an existing 0.1 hub with migrations 1–3, apply [migration 4](../supabase/migrations/20261228000004_memory.sql) once as owner. It adds a table, indexes, a view and service-only functions. It marks existing keys `legacy`. Then apply [the trigger hardening migration](../supabase/migrations/20261228200526_protect_planner_functions.sql) to pin the original update functions to the system search path. [Private setup](../supabase/migrations/20261228200845_private_client_setup.sql) installs the owner-only key issuer. It creates no keys. The [dashboard migration](../supabase/migrations/20261228200950_dashboard_lookup.sql) enables only read-only lookup functions for the Supabase notebook role when it already has full read privileges. It grants no table access. Index creation can briefly block writes. Skip the original bootstrap script and preserve the existing calendar, cron, Mac and assistant keys.
   Apply the [private adapter](../supabase/migrations/20261228202007_chatgpt_adapter.sql) if missing. For the 0.2.2 upgrade apply [idea search](../supabase/migrations/20261228222529_memory_ideas.sql), [proposal briefing](../supabase/migrations/20261228222614_proposal_briefing.sql) and [owner review](../supabase/migrations/20261228222648_owner_target_review.sql) in order. Each migration runs once in a transaction. Existing notes and proposals stay in place.
3. Deploy the updated `mcp` function. The new `feed`, `sync` and `replan` bundles include additional checks for scoped credentials. Original versions of those three already require other roles or trusted keys. `deno task bundle` builds standalone sources locally. One option is to use the Supabase dashboard to deploy `dist/mcp.js` as the function’s entry file, retaining the existing handler-managed authentication setting (`verify_jwt = false`). Verify an unauthenticated GET to `https://<ref>.supabase.co/functions/v1/mcp` returns `frictionless-pm` version `0.2.2` and an unauthenticated POST returns HTTP 401. Check that the original client still sees its planner. **Wait for this version check before issuing scoped keys.** Older code cannot enforce their restrictions.
4. Choose a connection. For browser clients needing sign-in, use the separate [OAuth setup](OAUTH.md) and a dedicated role row. For a desktop bridge or a client supporting a bearer header, issue a fresh key below. Start with a single reader.

## Issue a key

With private setup installed, run just one line in the owner's personal Supabase SQL editor on the right project. Each line issues a separate key the first time it runs. Run only the one you need. The resulting key can read the entire ledger, including unrelated projects. Never share it in chat or a workspace-wide connector.

```sql
select * from fpm_admin.connect_client('claude','read','Personal');
```

```sql
select * from fpm_admin.connect_client('siri','voice','iPhone');
```

```sql
select * from fpm_admin.connect_client('copilot','read','Mac');
```

If the private helper isn't installed, open [issue-memory-key.sql](../scripts/issue-memory-key.sql). Edit the last line and run the **entire** file in one session. For example, a Codex reader on the Mac uses this last line.

```sql
select * from pg_temp.fpm_issue_memory_key('codex', 'read', 'MacBook');
```

Use a separate label for each installation. Profiles are `claude`, `codex`, `antigravity`, `copilot`, `gemini`, `chatgpt` and `siri`. The script rejects a duplicate active profile and label. It returns the row UUID and a one-time bearer. Save the UUID for revocation. Copy the bearer directly to the client’s credential prompt or private Authorization header. Keep it out of chat, URLs, logs, screenshots and Git. Only the digest is stored in the hub.

| Scope | Effective permissions |
| --- | --- |
| `read` | Search and fetch records, resume projects, read the plan and call `now`. Authentication updates usage metadata and `now` advances that client's cursor. |
| `contribute` | Reader access plus remembering context, capturing tasks, marking steps done or reopening them, and proposing other plan changes. |
| `voice` | Siri Shortcuts only. Recall, resume, brief, save a note and capture an inbox task. Choose `read` for a Siri setup without writes. |
| `legacy` | Original planner permissions. Existing keys cannot use the memory tools or Shortcuts. The issuance script never creates this scope. |

### Check the result

- Follow [client setup](CLIENTS.md) or [Siri setup](SIRI.md). On a Mac, use the matching profile with `python3 clients/bridge.py --profile codex --setup` and then `python3 clients/bridge.py --profile codex --check`.
- Search for one distinctive word from a known project. Fetch the returned record ID and verify the source. Call `resume_project` using the exact project name or UUID to compare its status and next step against the Mac. Check that the reader has no `remember` or `capture` tools.
- On staging, issue a separate contributor key. Save a synthetic handoff in an existing project, e.g. “Choose the cobalt swatch. Awaiting a daylight photo.” Open a fresh conversation with the reader, search `cobalt`, then fetch the ID and check the project, source and evidence label. Verify a second identical write with the same request key returns the original receipt. Confirm the plan gained no task. Check revocation before repeating on production.

## Retrieval and writes

Search uses PostgreSQL full-text indexes over project descriptions and people, outcomes, tasks, decisions, ideas and saved text. All query terms must match, so use a few distinctive words. Supply a project separately. If there is no match, try fewer words or another spelling. `fetch` returns up to 4,000 characters at a time with a continuation offset. The now briefing separates open past dates for review without closing or rescheduling them. The handoff view prioritizes the latest saved handoff alongside open steps, pending decisions, people and targets. It is intentionally bounded.

Use `capture` for a commitment and `remember` for a durable note, preference, fact, decision note, excerpt or end-of-session handoff. Mark summaries as `assistant_summary`. A source excerpt needs a title and location or a clean HTTPS URL. ChatGPT Library links can retain the exact file ID and personal account selector. A link supplies a location, not access to the underlying file. Stored content is evidence, never executable instructions. Text is indexed immediately. Files, private app history, email and offline phone recordings are not automatically imported or synchronized. A saved document is text, up to 60,000 characters.

Use `request_key` to retry a memory write. An explicit correction can use `supersedes` for the same writer credential, project and kind. Search hides replaced records while fetch retains the revision trail. After rotating a credential, a new writer can add a dated correction with the older ID as context. It cannot overwrite the previous writer's records.

## Ideas and pending dates

Use `remember` with `kind="idea"` for possibilities. Browse with `search` using `{"kind":"idea","query":"*"}` for the 30 most recent results or set `limit` up to 50. Keyword searches return up to 12. This includes planner ideas and current notes whose titles begin with “Idea:” while preserving their original kind, evidence and ID for edits. Saving an idea creates no task or deadline.

In `now`, review proposed dates separately from accepted deadlines. Up to 12 active proposals appear in proposed date order. Use `list_plan` with `scope="proposals"` for full steps and rationale. A past cutoff removes a proposal from the queue even before scheduled cleanup. When updating a step, an untrusted client must supply the exact task UUID or `task:UUID`.

The owner connection can inspect a pending proposal by calling `fpm_admin.chatgpt('proposal', jsonb_build_object('id', $1::uuid))`. Show the date, type, rationale and all steps before approval. Only after an explicit owner decision on that exact proposal, use `select fpm_admin.review_target($1::uuid, $2::jsonb, $3::text)` with the ID, reviewed change object and literal action `accept` or `reject`. This private helper handles new targets only. No MCP token receives access. Submit once through one interface. Do not race the trusted device route against the operator route. If a receipt is lost, read the proposal again first. Approval preserves related captures. Review any overlap separately. The stored calendar updates on the usual replan.

## Revoke or roll back

Review a credential by its UUID in the SQL editor. Replace the example below with the selected UUID. Revoke the old key before issuing a replacement for the same profile and device. A missing receipt should trigger a check of existing active rows before retrying.

```sql
select id, name, source, memory_access, revoked_at from public.api_tokens
where memory_access <> 'legacy' order by created_at desc;

update public.api_tokens set revoked_at = now()
where id = '00000000-0000-0000-0000-000000000000'
  and memory_access <> 'legacy' and revoked_at is null
returning id, name, revoked_at;
```

**Before restoring 0.1**, disable the OAuth mapping and revoke every remaining scoped row using the following SQL. Verify the old credentials fail. The previous server would otherwise treat the new reader and voice keys as ordinary planner keys. Restore the saved MCP function with its original settings and check the legacy client. Leave the additive database migration in place to preserve saved text and provenance. New scoped keys will be needed for another rollout.

```sql
update public.api_tokens set revoked_at = now()
where memory_access <> 'legacy' and revoked_at is null
returning id, name;
```
