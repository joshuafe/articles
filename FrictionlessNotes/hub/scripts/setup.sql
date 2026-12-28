-- frictionless-pm · first-run setup, run once after the migrations are applied
-- and the edge functions are deployed. Replace <ref> with the project ref.
--
-- 1. Where the functions live (pg_cron reads this to call `replan`).
begin;
do $$
declare origin text := 'https://<ref>.supabase.co';
begin
  if origin !~ '^https://[a-z0-9]{20}[.]supabase[.]co$' then
    raise exception 'Set the project origin for this new hub before running setup.';
  end if;
  if exists(select 1 from public.api_tokens) then
    raise exception 'Existing credentials found. Use the upgrade guide instead of first-run setup.';
  end if;
  update public.settings set hub_url = origin where id = 1;
end $$;

-- 2. The cron token: a trusted device token the scheduled job presents to `replan`.
--    Stored in Vault; never shown again.
do $$
declare tok text;
begin
  if not exists (select 1 from vault.secrets where name = 'hub_cron_token') then
    tok := create_api_token('pg_cron replan', 'device', 'cron', true);
    perform vault.create_secret(tok, 'hub_cron_token', 'bearer token pg_cron uses to call the replan edge function');
  end if;
end $$;

-- 3. Store these two values privately. Use issue-memory-key.sql for assistants.
select 'mac' as who, create_api_token('FrictionlessMac', 'device', 'mac', true) as token
union all
select 'feed', create_api_token('Calendar feed', 'feed', 'feed', false);
commit;
