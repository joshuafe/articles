# Connect a desktop assistant

These read-only configurations point to the personal hub at `zxslnlhnfsaglobsfodn.supabase.co`. Use them only for that project. They contain no key. A connected client can read **every project** in the hub. Use a personal account and trusted workspace. Keep tool approvals on.

Choose one section below. Open your [private Supabase SQL editor](https://supabase.com/dashboard/project/zxslnlhnfsaglobsfodn/sql/new) and run only the matching line. Copy `bearer_once` to the credential prompt for that app. Keep `credential_id` for revocation. Never paste the key into a chat, configuration file, URL or command. If connecting a second device, change `Desktop` to another label.

Run installation commands from the folder containing this README. If the same server is already connected, disable that older entry first.

## Antigravity App and CLI

```sql
select * from fpm_admin.connect_client('antigravity','read','Desktop');
```

```sh
agy plugin validate ./antigravity
agy plugin install ./antigravity
```

In **Plugins** or the CLI’s `/plugin`, turn on **Frictionless PM** and supply the key in the setup dialog. The plugin starts disabled until configured. Keep the included files together. The plugin handles its credential variable.

## Gemini CLI

For installations with access to Gemini CLI. This extension uses the CLI’s sensitive setting prompt.

```sql
select * from fpm_admin.connect_client('gemini','read','Desktop');
```

```sh
gemini extensions install ./gemini-cli
```

Provide the key at the installation prompt. Restart the CLI and check `/mcp`. For Gemini on the web or a phone, a separate Connected App and hosted sign-in are required.

## GitHub Copilot in VS Code

```sql
select * from fpm_admin.connect_client('copilot','read','Desktop');
```

Choose the setup matching the harness selected in Chat.

- **Copilot**. Merge `copilot/mcp-config.json` into your personal Copilot `mcp-config.json` under `mcpServers`. Keep the placeholder intact. Supply `FPM_COPILOT_TOKEN` through a secret manager or use this temporary Mac zsh session. Quit VS Code first. Run the following in a trusted local folder with the `code` launcher installed. Paste the key only after the hidden prompt appears. Relaunch this way when you need a new session. VS Code and child processes may inherit this variable.
- **Local** (older VS Code). Run **MCP: Open User Configuration**. Merge both `inputs` and `servers` from `vscode-local/mcp.json`. Start the server and supply the key when VS Code prompts. This input prompt is specific to the Local harness.

```zsh
(
  unsetopt XTRACE
  read -rs 'FPM_COPILOT_TOKEN?Frictionless PM key (hidden): ' || exit 1
  print
  [[ -n "$FPM_COPILOT_TOKEN" ]] || exit 1
  export FPM_COPILOT_TOKEN
  code --new-window
)
```

Check **Chat: Open Customizations → MCP Servers** in the Copilot harness. Personal Microsoft Copilot uses its own account connections. This configuration is for GitHub Copilot.

## Test and disconnect

Ask “Use Frictionless PM to search for auxiliary brain, fetch the source, then resume Frictionless PM. What remains open?” Confirm the result names a source and an open step. If access fails, check the credential, app approval and connection settings. The configurations themselves never grant write permissions.

To revoke the selected installation, substitute its credential UUID in the SQL editor and run this statement. Remove that registration from the client as well.

```sql
update public.api_tokens set revoked_at = now()
where id = '00000000-0000-0000-0000-000000000000' and memory_access = 'read' and revoked_at is null
returning id, name;
```

Official references include [Antigravity plugins](https://antigravity.google/docs/build-plugins/), [Gemini CLI extensions](https://geminicli.com/docs/extensions/reference/), [Gemini MCP](https://geminicli.com/docs/tools/mcp-server/) and [VS Code MCP configuration](https://code.visualstudio.com/docs/agents/reference/mcp-configuration).
