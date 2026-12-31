# Frictionless PM hub

This is the single-owner Supabase backend for [FrictionlessNotes](../DESIGN-PM.md). It keeps the original project ledger, typed deadlines, deterministic scheduler, Mac sync and calendar feed. Version 0.2.2 separates proposed dates from commitments, supports idea search across older notes and new entries, and keeps source links for handoffs. Siri Shortcuts has a separate route.

**Upgrading the original project?** Start with the [staged upgrade and rollback guide](docs/MEMORY.md). The original installation is recorded below. This source tree alone does not establish which version is currently deployed. Existing planner credentials keep their previous permissions.

| I want to… | Start here |
| --- | --- |
| Check the Mac setup | `python3 scripts/doctor.py` or `python3 scripts/doctor.py --offline` |
| Upgrade and issue a restricted key | [Memory setup](docs/MEMORY.md) · [SQL template](scripts/issue-memory-key.sql) |
| Connect an assistant or export a project brief | [Desktop and hosted clients](docs/CLIENTS.md) |
| Let ChatGPT or another assistant read the project wall | [Project wall](docs/PROJECT-WALL.md) |
| Install the desktop extensions | [Claude Desktop](clients/claude-desktop/README.md) · [Google and VS Code clients](clients/configs/README.md) |
| Set up hosted sign-in | [Optional OAuth](docs/OAUTH.md) |
| Ask Siri or dictate a note | [Shortcuts](docs/SIRI.md) |

## Local checks

Run from this directory with Python 3.9+, Node.js 22.7+ with npm and Deno 2. The database tests use a temporary PostgreSQL instance through PGlite. Dependencies may need a network connection to install. They never need production credentials.

```sh
sh scripts/check.sh
```

For individual checks use `deno task check`, `deno task test`, `deno task bundle` and, after installing test dependencies in `tests/`, `npm test --prefix tests`. In a complete checkout, `cd ../PlanCore && swift test` exercises the original Swift planner.

## Where information lives

- PostgreSQL holds areas, projects, targets, tasks, decisions and ideas. Saved memories add notes, preferences, handoffs and text excerpts. Search spans both. Mac edits become searchable through the existing synchronization path. Memory rows remain server-side and are separate from the Mac ledger cache and calendar.
- The planner in `planner/` computes capacity, slack and deadline risks. Memory notes never schedule work. A captured task enters the inbox. The scheduler refreshes its persisted plan every 30 minutes when cron is configured.
- MCP clients can call `now` or read `frictionless://now` to see deadlines, risks, today’s work and recent changes. The change cursor is per credential. `list_plan` and `frictionless://plan` return a broader plan. Call `search`, `fetch` and `resume_project` to retrieve context. `remember` stores a reference. Tool availability depends on the credential.
- Contributors can complete or reopen steps. Proposed dates, scope changes and additional steps require review. The trusted planner owner can accept or reject proposals. Unresolved proposals expire after seven days when the scheduled job is running. Each assistant needs its own credential.

## Endpoints

All paths are relative to the chosen project origin `https://<ref>.supabase.co`. Use the Authorization Bearer header for MCP and device requests. Protect the private calendar subscription link separately.

| Method and path | Purpose |
| --- | --- |
| `GET /functions/v1/mcp` without credentials | Public server version and transport |
| `POST /functions/v1/mcp` | Streamable HTTP, JSON-RPC 2.0 |
| `POST /functions/v1/mcp/shortcuts` | Short spoken response for Apple Shortcuts |
| `GET /functions/v1/mcp/oauth-protected-resource` | Discovery when OAuth is configured |
| `GET /functions/v1/feed?t=<feed token>` | Calendar subscription with deadlines and milestones |
| `POST /functions/v1/replan` | Recompute the stored schedule with a trusted key |
| `GET` or `POST /functions/v1/sync` | Mac snapshot or change batch with a trusted device key |

## Fresh install only

1. Choose a dedicated Supabase project and apply all migrations in `supabase/migrations/` in filename order. The third uses pg_cron, pg_net and Vault for scheduled work.
2. Run `deno task bundle` and deploy the four functions from the corresponding files in `dist/` as individual Edge Functions. Each function handles its own credentials, so its Supabase gateway setting is `verify_jwt = false`. Check that unauthenticated POST requests to MCP fail with 401.
3. Inspect `scripts/setup.sql` locally. **Replace its existing project origin with the new project's exact origin** before running it. This matters because scheduled requests carry a privileged credential. Run once in the owner's SQL editor. Store the outputs privately. Follow the [memory guide](docs/MEMORY.md) to create separate restricted assistant keys after verifying the deployed server version.
4. Verify the Mac sync and schedule in a test project. Check `cron.job_run_details` after the next scheduled run. The Mac opens `~/Library/Application Support/FrictionlessNotes/ledger.json` offline. The first connection can seed an empty hub from that cache. Confirm the project and back up both sides before connecting.

The Mac reads `hub.json` beside the cache. The following shows its shape using placeholders.

```json
{ "url": "https://<ref>.supabase.co", "key": "fpm_mac_…" }
```

Subscribe by URL in the calendar client, using only a dedicated feed key. Add `&m=0` for deadlines only or `&blocks=1` to include timed blocks. The feed uses stable event IDs and sequence numbers. Calendar apps poll on their own schedule, so changes can lag the live hub.

## Original deployment record

On November 9, 2026, the project was recorded as `frictionless-pm`, ref `zxslnlhnfsaglobsfodn`, in us-east-1. The original rollout applied migrations 1–3 plus `fix_apply_changes_state_cast`, now folded into the second migration. It verified the calendar, MCP initialization, plan and capture tools, proposal handling, scheduled replan and a Mac sync round trip. The owner kept original credentials locally in `~/Library/Application Support/FrictionlessNotes/hub-tokens.txt`, with the Mac key in `hub.json` beside it. Keep both files private.
