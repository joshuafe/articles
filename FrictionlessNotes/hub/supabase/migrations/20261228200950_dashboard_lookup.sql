-- Supabase runs project notebooks as its built-in read-only operator.
-- Only supply read-only, caller-rights lookups to an operator that can
-- already read the data. No new table grants or row security changes.
do $$
declare
  operator_role regrole := to_regrole('supabase_read_only_user');
  signature regprocedure;
begin
  if operator_role is null then return; end if;
  if not pg_has_role(operator_role, 'pg_read_all_data', 'member')
    or not has_table_privilege(operator_role, 'public.memories','select')
    or not has_table_privilege(operator_role, 'public.fpm_records','select') then
    return;
  end if;
  foreach signature in array array[
    'public.fpm_terms(text)'::regprocedure,
    'public.fpm_people(text[])'::regprocedure,
    'public.fpm_index(text,text)'::regprocedure,
    'public.fpm_project(text)'::regprocedure,
    'public.fpm_search(text,text,integer,text)'::regprocedure,
    'public.fpm_resume(text)'::regprocedure
  ] loop
    if not exists (select from pg_proc where oid=signature and not prosecdef and provolatile in ('s','i')) then
      raise exception 'Dashboard functions must be read-only invokers.';
    end if;
    execute format('grant execute on function %s to %s',signature,operator_role);
  end loop;
end $$;
