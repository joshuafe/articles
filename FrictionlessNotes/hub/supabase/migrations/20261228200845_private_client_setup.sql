-- The operator can run a single statement inside the private SQL editor.
-- No credential is issued on installation. No API, client or assistant grants.
create schema fpm_admin;
revoke all on schema fpm_admin from public, anon, authenticated, service_role;
create function fpm_admin.connect_client(
  client text, permission text, device text
) returns table (credential_id uuid, profile text, access_level text, bearer_once text)
language plpgsql security invoker set search_path = pg_catalog as $$
declare
  label text;
  secret text;
begin
  if client is null or client not in ('claude','codex','antigravity','copilot','gemini','chatgpt','siri') then
    raise exception 'Choose one supported client profile.';
  end if;
  if permission is null or not (permission = 'read'
       or (permission = 'contribute' and client <> 'siri')
       or (permission = 'voice' and client = 'siri')) then
    raise exception 'Choose read, contribute for an assistant, or voice for Siri.';
  end if;
  if device is null or lower(device) = 'choose_device' or device <> btrim(device)
     or device !~ '^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,39}$' then
    raise exception 'Choose a short device label, e.g. MacBook.';
  end if;
  label := 'Memory / ' || client || ' / ' || device;
  -- Serialize administrator issuance. Running twice cannot silently leave a
  -- second active key with the same label, including a higher-privilege one.
  lock table public.api_tokens in share row exclusive mode;
  if exists (select 1 from public.api_tokens where lower(name) = lower(label) and revoked_at is null) then
    raise exception 'A key for that client and device is active. Review its ID before rotating.';
  end if;
  secret := 'fpm_' || client || '_' || encode(extensions.gen_random_bytes(24), 'hex');
  return query
    insert into public.api_tokens(name, kind, source, token_hash, trusted, memory_access)
    values (label, 'assistant', client, encode(extensions.digest(secret,'sha256'),'hex'), false, permission)
    returning id, source, memory_access, secret;
end $$;

revoke all on function fpm_admin.connect_client(text,text,text) from public, anon, authenticated, service_role;
