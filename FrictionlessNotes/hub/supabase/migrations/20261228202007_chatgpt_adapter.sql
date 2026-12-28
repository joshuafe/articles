-- Private adapter for the owner's existing Supabase connection. No public API.
-- A random digest with no underlying bearer identifies the author for audit
-- and retries. Only the operator can use this function. Never return a secret.
create function fpm_admin.chatgpt(op text, a jsonb default '{}'::jsonb)
returns jsonb language plpgsql security invoker set search_path=pg_catalog as $$
declare
  writer uuid; r jsonb; item public.tasks; today_local date;
  body text := btrim(a->>'text'); label text; ref text := a->>'locator';
  memory_kind text := coalesce(a->>'kind','note');
  token_label constant text := 'Internal / Frictionless PM skill';
begin
  if a is null or jsonb_typeof(a)<>'object' or op is null then raise exception 'Supply an operation and object.'; end if;
  if op='now' then
    select (now() at time zone timezone)::date into today_local from public.settings where id=1;
    return jsonb_build_object(
      'today',today_local,'last_plan',(select max(computed_at) from public.assessments),
      'upcoming',coalesce((select jsonb_agg(x) from (select id,title,due,kind from public.targets
        where not done and due>=today_local order by due,id limit 8)x),'[]'),
      'review_status',coalesce((select jsonb_agg(x) from (select id,title,due,kind from public.targets
        where not done and due<today_local order by due desc,id limit 10)x),'[]'),
      'scheduled',coalesce((select jsonb_agg(x) from (select k.id,k.text,b.minutes
        from public.allocations b join public.tasks k on k.id=b.task_id left join public.targets t on t.id=k.target_id
        where b.day=today_local and not k.done and not coalesce(t.done,false)
          and coalesce(t.due,today_local)>=today_local and coalesce(k.due_date,today_local)>=today_local
        order by b.position limit 8)x),'[]'),
      'open_decisions',coalesce((select jsonb_agg(x) from (select d.id,d.question from public.decisions d
        left join public.targets t on t.id=d.target_id where d.answered_at is null
        and (d.deferred_until is null or d.deferred_until<=now()) and not coalesce(t.done,false)
        and (d.raised_by<>'engine' or coalesce(t.due,today_local)>=today_local)
        order by d.asked_at desc limit 5)x),'[]'),
      'latest',coalesce((select jsonb_agg(x) from (select at,source,kind,entity,entity_id,left(summary,200) summary
        from public.events order by id desc limit 5)x),'[]'));
  elsif op='resume_project' then return public.fpm_resume(a->>'project');
  elsif op='search' then return public.fpm_search(a->>'query',a->>'project',6,a->>'kind');
  elsif op='fetch' then
    if coalesce(a->>'id','') !~ '^(task|idea|project|target|decision|memory):[0-9a-f-]{36}$' then raise exception 'Use the full record ID.'; end if;
    return public.fpm_fetch(a->>'id',coalesce((a->>'offset')::int,0));
  elsif op not in ('capture','remember','update_step') then raise exception 'Unsupported operation.'; end if;
  if a::text ~* 'fpm_[[:alnum:]_]+_[0-9a-f]{48}|BEGIN [^"]*PRIVATE KEY|sb_secret_|sk-proj-' then
    raise exception 'Remove credentials.'; end if;
  if op in ('capture','remember') and (coalesce(body,'')='' or jsonb_typeof(a->'text')<>'string') then
    raise exception 'Supply text.'; end if;
  if op='capture' and a - array['text','project'] <> '{}'::jsonb then raise exception 'Unsupported capture fields.'; end if;
  if op='remember' then
    if a - array['text','project','title','kind','locator','request_key'] <> '{}'::jsonb
       or (ref ~* 'https?://' and ref !~ '^https://[a-zA-Z0-9.-]+(/[^?#[:space:]@]*)?$') then
      raise exception 'Check fields or source link.'; end if;
    label:=coalesce(nullif(btrim(a->>'title'),''),left(body,90));
  end if;
  if op='update_step' and (a - array['id','done'] <> '{}'::jsonb or a->'done' is distinct from 'true'::jsonb
       or coalesce(a->>'id','') !~ '^(task:)?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') then
    raise exception 'Completion requires one exact task ID and done=true.'; end if;
  perform pg_advisory_xact_lock(hashtext(token_label));
  select id into writer from public.api_tokens where name=token_label and source='chatgpt'
     and memory_access='contribute' and kind='assistant' and not trusted and revoked_at is null;
  if writer is null then
    if exists(select from public.api_tokens where name=token_label) then raise exception 'Skill writer disabled.'; end if;
    insert into public.api_tokens(name,kind,source,token_hash,trusted,memory_access)
      values(token_label,'assistant','chatgpt',encode(extensions.gen_random_bytes(32),'hex'),false,'contribute')
      returning id into writer;
  end if;
  if op='capture' then
    r:=public.fpm_capture(writer,body,a->>'project');
    return r || jsonb_build_object('receipt',case when (r->>'duplicate')::boolean then '→ Already captured · ' else '→ Captured · ' end ||
      left(regexp_replace(body,'[[:space:]]+',' ','g'),130)||' (inbox · id '||(r->>'taskId')||')');
  elsif op='remember' then
    return public.fpm_remember(writer,body,label,memory_kind,'assistant_summary',a->>'project',ref,null,a->>'request_key');
  end if;
  select * into strict item from public.tasks where id=replace(a->>'id','task:','')::uuid and category='todo' for update;
  if not item.done then
    update public.tasks set done=true,done_at=now(),state='done' where id=item.id;
    perform public.log_event('chatgpt',writer,'done','task',item.id,item.text);
  end if;
  return jsonb_build_object('taskId',item.id,'done',true,'duplicate',item.done,'receipt',
    case when item.done then '→ Already done · ' else '→ Done · ' end || left(regexp_replace(item.text,'[[:space:]]+',' ','g'),130));
end $$;
revoke all on function fpm_admin.chatgpt(text,jsonb) from public,anon,authenticated,service_role;
