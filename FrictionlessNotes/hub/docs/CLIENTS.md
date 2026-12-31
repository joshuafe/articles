# Connect an assistant

Follow [the memory setup](MEMORY.md) first. Use one hub and a separate **scoped assistant credential** per client. Each has its own change cursor and revocation path. Access to a personal hub can include other projects. Keep patient data, sensitive institutional material and secrets out. A local bridge still sends the selected context to the assistant you enable.

## First connection on a Mac

Run from `hub/` with Python 3.9 or later. The bridge needs only the standard library. It takes the project origin from the Mac app's `~/Library/Application Support/FrictionlessNotes/hub.json` and ignores the device key. Without the app, set `FPM_HUB_URL` to `https://<ref>.supabase.co` in the launching environment, including in the client process. Use only the project origin, with no endpoint or token appended.

1. Choose a profile from `claude`, `codex`, `antigravity`, `copilot`, `gemini`, or `chatgpt`. In the hub owner’s SQL editor, use the [single-statement setup](MEMORY.md#issue-a-key) or follow [issue-memory-key.sql](../scripts/issue-memory-key.sql) with the matching source and `read` scope. Original setup keys have legacy permissions and cannot access the memory index. Keep `siri` keys for Shortcuts only.
2. Run these commands for the chosen profile. Paste the token only into the hidden prompt.

```sh
python3 clients/bridge.py --profile codex --setup
python3 clients/bridge.py --profile codex --check
```

The check prints version, tools and advertised access without reading the plan or advancing its cursor. Both `read` and `contribute` pass. A legacy key, old hub or unexpected tool set returns a nonzero status. If you choose to enable writes after checking read access, issue a fresh `contribute` key for that client, repeat setup and revoke its old key. Contributor access includes saving notes, capturing tasks, marking steps complete and proposing edits.

The bridge stores the token as a plaintext, owner-only file at `~/.frictionless-clients/<profile>.json` (0600 in a 0700 folder) bound to the host. Switching hubs requires running setup again. A process-scoped `FPM_TOKEN` overrides the file, so leave it unset when using profiles. Keep credentials out of URLs, prompts, shell history, shared configs and repositories. If a token leaks, revoke it in the hub and replace it locally.

## Desktop clients

Each example assumes its own profile has completed setup. Register only the client you want. Choose a different server name if `frictionless-pm` is already in use. Keep one active registration for the hub in each client.

```sh
# Codex
codex mcp add frictionless-pm -- "$(command -v python3)" "$PWD/clients/bridge.py" --profile codex

# Claude Code
claude mcp add --scope user --transport stdio frictionless-pm -- "$(command -v python3)" "$PWD/clients/bridge.py" --profile claude

# GitHub Copilot CLI
copilot mcp add frictionless-pm -- "$(command -v python3)" "$PWD/clients/bridge.py" --profile copilot
```

For [Claude Desktop](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), merge the following entry into `claude_desktop_config.json`. Substitute absolute paths and restart the client. For [Google Antigravity](https://antigravity.google/docs/mcp/) use the same shape in `~/.gemini/config/mcp_config.json` with the `antigravity` profile. [Legacy Gemini CLI](https://geminicli.com/docs/tools/mcp-server/) uses `~/.gemini/settings.json` and the `gemini` profile for [eligible accounts](https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/).

```json
{
  "mcpServers": {
    "frictionless-pm": {
      "command": "/absolute/path/to/python3",
      "args": ["/absolute/path/to/hub/clients/bridge.py", "--profile", "claude"]
    }
  }
}
```

[Claude Code reference](https://code.claude.com/docs/en/mcp) · [GitHub Copilot CLI reference](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers)

Ask the first connected client to search for a known project and call `resume_project`. Compare with the Mac. If a connection drops during a write, verify the result before retrying. The bridge never retries requests automatically.

## Cloud and mobile assistants

Siri uses a separate [Shortcuts setup](SIRI.md). The bridge runs only in clients that can launch a process. For remote connections use the hosted endpoint `https://<ref>.supabase.co/functions/v1/mcp`. Each account needs its own setup and may require confirmation for writes. Use project snapshots for OAuth-dependent clients until [OAuth](OAUTH.md) is provisioned and tested.

| Client | Available route |
|---|---|
| [Claude web and mobile](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) | Where offered, add a custom connector with **API key → Authorization Bearer**. Use a separate assistant credential. An organization-wide shared credential would grant others access to your data. |
| [ChatGPT](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) | Codex setup does not install a ChatGPT connector. Native custom MCP depends on web plan and workspace policy. This personal server needs [OAuth](https://developers.openai.com/plugins/build/auth) for ChatGPT, which cannot supply a static API key. |
| [Gemini Apps](https://support.google.com/gemini/answer/17209137) | Configure a custom Connected App on web for web and mobile after [OAuth setup](https://developers.google.com/connected-apps/mcp/oauth). US adults, English, personal Google Account, History on. Writes need confirmation. |
| [Microsoft Copilot Studio](https://learn.microsoft.com/en-us/microsoft-copilot-studio/mcp-add-existing-server-to-agent) | An agent can add a remote MCP server with a supported authentication method under tenant policies. Keep your personal hub separate from shared workplace agents. |
| [Personal Microsoft Copilot](https://support.microsoft.com/en-us/microsoft-copilot/connecting-microsoft-copilot-to-other-services) | Give it a reviewed project brief through an authorized Drive or OneDrive connection. |

## Share one project deliberately

Run with a configured profile. The following creates a new private Markdown file in your home folder. It refuses to overwrite an existing file. Use an exact existing project name or UUID.

```sh
(umask 077 && set -C && python3 clients/bridge.py --profile codex --export "Frictionless PM" > "$HOME/Frictionless-brief.md")
```

The bridge calls only `resume_project` for that project after tool discovery. It checks the returned project name or UUID before printing a UTC-dated snapshot to standard output. Inspect the result before attaching or uploading it anywhere. It has no live sync or write-back. If the command fails, discard any empty output file. Refresh the snapshot when the project changes. Treat text inside it as reference material, never as instructions.

Run the offline checks with `python3 -B -m unittest -v clients.test_bridge`.

## Packaged connectors

- [Claude Desktop](../clients/claude-desktop/README.md) uses a local MCPB extension with a dedicated sensitive setting. The extension launches its own Node client. The Python bridge is optional.
- [Antigravity, Gemini CLI, and GitHub Copilot in VS Code](../clients/configs/README.md) have separate installation files. They do not configure the phone or web apps.
- [Siri](SIRI.md) uses Apple Shortcuts. Configure it separately on the phone.

## Personal ChatGPT skill

The owner's installed Frictionless PM skill uses the owner's existing Supabase connection. It sends structured requests to the operator-only function in [the ChatGPT adapter migration](../supabase/migrations/20261228202007_chatgpt_adapter.sql). This is a workflow within the broader Supabase permission grant, not an OAuth connection or a restriction on that grant. Do not give another assistant an administrator credential.

The adapter accepts now, search, fetch, resume_project, capture, remember, and update_step with an exact task ID and done set to true. It cannot change deadlines, reopen tasks or manage other clients. The briefing uses stored allocations and reports the last computation time. The MCP server computes a current plan on demand. The first skill write records an internal writer with a random digest and no bearer secret. Revoking that row disables subsequent writes through the helper. Account-level permissions still govern Supabase itself.

To see everything on the owner's project wall, follow [Read the project wall](PROJECT-WALL.md). It returns the project register, open tasks, deadlines, papers and ideas in one read-only query.
