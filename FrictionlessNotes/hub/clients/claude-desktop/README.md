# Frictionless PM for Claude Desktop

This private, unsigned desktop extension connects to one hub at
`https://zxslnlhnfsaglobsfodn.supabase.co/functions/v1/mcp`.
It does not install a cloud connector or enable Claude on other devices. Use a personal Claude account. A key can read every project in this hub. Claude receives the text it retrieves.

## Install

1. Sign in to the owner’s [Supabase SQL editor](https://supabase.com/dashboard/project/zxslnlhnfsaglobsfodn/sql/new). Run this line once to create a read-only Claude Desktop key.

   ```sql
   select * from fpm_admin.connect_client('claude','read','Claude Desktop');
   ```

2. In Claude Desktop open **Settings → Desktop app → Extensions → Manage → Advanced settings → Install Extension**. Older layouts show **Settings → Extensions**. Choose `Frictionless-PM.mcpb`. Review the host. Paste just the value from `bearer_once` into **Claude access key** and enable the extension. Keep the credential ID for revocation. Never paste the key in a chat. The extension asks Claude Desktop to use its OS-backed sensitive configuration.
3. Ask “Use Frictionless PM to find auxiliary brain, fetch its source and tell me what remains open.” Verify that Claude retrieves the Frictionless PM handoff and the source. If Claude offers no Frictionless PM tools, check the extension toggle, OS credential prompt, organization policy and network access.

## Access and troubleshooting

The read key supports search, fetch, project briefs and the current plan. For notes and captures, use a separate key with `contribute` in place of `read` and a new label. Contributors can also mark steps complete and propose changes. Revoke the old key before switching. To revoke a key, use its exact ID in the [owner’s key guide](https://github.com/joshuafe/articles/blob/codex/frictionless-memory-v02/FrictionlessNotes/hub/docs/MEMORY.md#revoke-or-roll-back). Removing the extension alone leaves its key active at the hub.

The bundled Node bridge sends MCP requests directly to the fixed HTTPS endpoint, never follows redirects and never retries a request. It rejects legacy credentials and other profiles. If a write times out, check the project before retrying. The bridge writes no local copy of your ledger.

[Claude Desktop installation and sensitive settings](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop)

## Rebuild from GitHub

Run `node --test test.cjs` here. Put the CLI from `@anthropic-ai/mcpb@2.1.2` on your PATH and run `sh build.sh`. The output goes to `hub/dist/Frictionless-PM.mcpb`. ImageMagick 7 adds the optional icon. The installed package has no third-party runtime dependencies.
