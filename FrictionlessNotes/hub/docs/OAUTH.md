# Optional sign-in for hosted MCP clients

This adapter is **off by default**. It adds discovery and a token verifier to the existing single-owner MCP endpoint. Supabase Auth handles sign-in. The owner must configure Auth, a web consent page, and each authorized client separately. No account, consent site or grant is created by this code.

## Configure one read-only client first

1. Apply the memory migration and deploy the updated MCP function to the dedicated hub project. Keep the function's gateway `verify_jwt = false` so that the handler can answer public discovery and verify credentials itself. Keep the ledger inaccessible to the PostgREST `anon` and `authenticated` roles. This service uses the hub's existing server-only database client after checking identity and permissions.
2. Follow the [Supabase MCP deployment guide](https://supabase.com/docs/guides/ai-tools/byo-mcp#add-authentication) and [OAuth server setup](https://supabase.com/docs/guides/auth/oauth-server/getting-started). Use an asymmetric signing key (ES256 or RS256). Set up a Supabase Auth account for the owner and record its user UUID. Enable the OAuth 2.1 server. **Host sign-in and a consent page** using the OAuth Consent block linked from that guide. Set the project's Site URL and authorization path to the hosted frontend. The page must show the client and requested access and offer approve and deny. Review any existing site settings and hooks before changing them.
3. Register the assistant with the exact redirect URI it supplies. Prefer a fixed registration where supported. Clients requiring dynamic registration need that setting enabled in Auth. To bootstrap discovery, set the owner and the empty mapping `{}` described below. This allows discovery while denying every OAuth tool call. Confirm the actual client UUID and redirect URI in Auth independently before allowlisting. Do not authorize a client by its display name.
4. In the Supabase SQL editor create a **separate** untrusted role row for this client. The random placeholder hash does not generate a usable static bearer. Give each client a unique name and source. Keep the returned row UUID for the mapping.

```sql
insert into public.api_tokens(name,kind,source,token_hash,trusted,memory_access)
values ('ChatGPT OAuth','assistant','chatgpt',encode(extensions.gen_random_bytes(32),'hex'),false,'read')
returning id;
```

5. Require a token audience specific to this MCP service. Supabase's default `authenticated` audience is rejected. Use a [custom access token hook](https://supabase.com/docs/guides/auth/auth-hooks/custom-access-token-hook) to set the [OAuth audience](https://supabase.com/docs/guides/auth/oauth-server/token-security#customizing-the-audience-claim) on both initial issuance and refresh. For a new hook, adapt the example below before running it. Replace the example client UUID and `PROJECT_REF`. If a hook already exists, add the same conditional to it, preserving its other logic.

```sql
create function public.fpm_oauth_audience(event jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
begin
  if event #>> '{claims,client_id}' in ('11111111-1111-4111-8111-111111111111') then
    event := jsonb_set(event, '{claims,aud}',
      to_jsonb('https://PROJECT_REF.supabase.co/functions/v1/mcp'::text));
  end if;
  return event;
end
$$;
revoke execute on function public.fpm_oauth_audience(jsonb) from public, anon, authenticated;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.fpm_oauth_audience(jsonb) to supabase_auth_admin;
```

Select the function under Auth → Hooks → Custom Access Token. The hook changes the audience only for the listed clients. A stale access token issued before this change will fail. Start a fresh authorization.

6. Set these Edge Function secrets in the project dashboard. Use lowercase UUIDs. Use the same client list in the hook and mapping.

| Name | Value |
| --- | --- |
| `FPM_OAUTH_OWNER_ID` | Owner's Supabase Auth user UUID |
| `FPM_OAUTH_CLIENTS` | JSON object mapping each OAuth client UUID to a different `api_tokens.id`, e.g. `{"11111111-1111-4111-8111-111111111111":"22222222-2222-4222-8222-222222222222"}` |
| `FPM_OAUTH_PUBLISHABLE_KEY` | Project publishable key. Falls back to the injected `SUPABASE_ANON_KEY` where available. Never use a service key here. |

## Verify and revoke

Use the hosted project origin, without a custom domain or trailing slash. An unauthenticated POST to `https://PROJECT_REF.supabase.co/functions/v1/mcp` should return 401 with a Bearer challenge pointing to `/functions/v1/mcp/oauth-protected-resource`. GET that URL and check the issuer is the same project's `/auth/v1`. The client must follow the challenge, support Supabase's OAuth flow with PKCE, and send the access token through the Authorization header. No client credentials belong in the URL.

Use a test project or synthetic note to verify sign-in, search and denied writes. Confirm access still works after refresh. Test revocation by setting the dedicated row's `revoked_at` to `now()` and checking the next request fails. Remove the mapping and revoke the grant in Auth as well. To turn OAuth off completely, unset `FPM_OAUTH_CLIENTS`. This leaves the existing bearer path in place.

Supabase Auth [validates the bearer](https://supabase.com/docs/reference/javascript/auth-getuser) on every request. The handler checks issuer, resource audience, role, owner, expiry and OAuth client UUID, then reloads the allowed row. Only `read` and `contribute` scopes on untrusted assistant rows qualify. A contributor can add information and capture tasks. Use a fresh, dedicated row to keep each assistant's attribution and permissions separate.

This is a staged integration. The tests mock Auth and the database. Browser connector availability, registration, consent, token refresh and compatibility with individual Gemini, ChatGPT or other accounts still require live validation. A client that re-registers under another UUID will need a new allowlist entry. Never weaken the audience or client check to accommodate it.
