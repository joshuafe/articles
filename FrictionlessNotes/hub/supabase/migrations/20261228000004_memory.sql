-- Single-user hub. All existing assistant credentials retain their previous scope.
-- Apply once after the ledger and functions migrations. Run as one transaction.
begin;
alter table public.api_tokens add column memory_access text not null default 'legacy'
  check (memory_access in ('legacy','read','contribute','voice')),
  add constraint scoped_tokens_are_assistants check
  (memory_access = 'legacy' or (kind = 'assistant' and not trusted));

create table public.memories (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects(id) on delete set null,
  kind text not null check (kind in ('note','fact','preference','decision_note','handoff','document')),
  title text not null check (length(btrim(title)) between 1 and 200),
  body text not null check (length(btrim(body)) between 1 and 60000),
  evidence text not null check (evidence in ('user_statement','assistant_summary','source_excerpt')),
  locator text check (length(locator) between 1 and 500),
  source text not null, token_id uuid references public.api_tokens(id) on delete set null,
  created_at timestamptz(3) not null default clock_timestamp(),
  supersedes uuid unique references public.memories(id),
  request_key text check (length(request_key) between 1 and 128),
  unique (token_id, request_key)
);
alter table public.memories enable row level security;
revoke all on public.memories from public, anon, authenticated;
grant select, insert on public.memories to service_role;
create index memories_scope on public.memories(project_id,created_at desc);
create index memories_time on public.memories(created_at desc);

-- Keep authoritative rows live. Expression indexes are maintained on edit and deletion,
-- including Mac writes. No copied ledger, embedding service or asynchronous rebuild.
create function public.fpm_terms(s text) returns text
language sql immutable parallel safe set search_path = pg_catalog as $$
 select regexp_replace(lower(coalesce(s,'')), '[^[:alnum:]]+', ' ', 'g')
$$;
create function public.fpm_index(a text,b text) returns tsvector
language sql immutable parallel safe set search_path = pg_catalog,public as $$
 select setweight(to_tsvector('simple',public.fpm_terms(a)), 'A') ||
        setweight(to_tsvector('simple',public.fpm_terms(b)), 'B')
$$;
-- array_to_string is stable for arbitrary types. This wrapper only takes text[].
create function public.fpm_people(a text[]) returns text
language sql immutable parallel safe set search_path = pg_catalog as $$
 select array_to_string(a,' ')
$$;

create index fpm_projects_search on public.projects using gin
  (public.fpm_index(name,coalesce(goal,'')||' '||coalesce(narrative,'')||' '||public.fpm_people(people)));
create index fpm_targets_search on public.targets using gin
  (public.fpm_index(title,coalesce(why_it_matters,'')||' '||coalesce(consequence_if_missed,'')));
create index fpm_tasks_search on public.tasks using gin
  (public.fpm_index(text,waiting_on));
create index fpm_decisions_search on public.decisions using gin
  (public.fpm_index(question,background||' '||why_now||' '||coalesce(answer,'')||' '||code));
create index fpm_ideas_search on public.ideas using gin (public.fpm_index(text,null));
create index fpm_memories_search on public.memories using gin
  (public.fpm_index(title,body||' '||coalesce(locator,'')));

create view public.fpm_records with (security_invoker=true) as
select 'project'::text as family, p.id, p.id as project_id, 'project'::text as kind,
  p.name as title, concat_ws(E'\n',p.goal,p.narrative,nullif(public.fpm_people(p.people),'')) as body,
  'ledger'::text as source, p.updated_at as stamp, p.status::text as state, null::text as locator,
  'ledger'::text as evidence, null::uuid as replaced_by, null::uuid as supersedes,
  public.fpm_index(name,coalesce(goal,'')||' '||coalesce(narrative,'')||' '||public.fpm_people(people)) as terms
from public.projects p
union all
select 'target',id,project_id,'target',title,
  concat_ws(E'\n',title,why_it_matters,consequence_if_missed,kind::text||' '||due::text),
  'ledger',updated_at,case when done then 'done' else 'open' end,null,'ledger',null,null,
  public.fpm_index(title,coalesce(why_it_matters,'')||' '||coalesce(consequence_if_missed,''))
from public.targets
union all
select 'task',k.id,coalesce(k.project_id,t.project_id),'task',left(k.text,160),
  concat_ws(E'\n',k.text,'Waiting on '||k.waiting_on,'Due '||k.due_date::text),
  coalesce(k.planned_by,'ledger'),k.updated_at,case when k.done then 'done' else k.state::text end,
  null,'ledger',null,null,public.fpm_index(k.text,k.waiting_on)
from public.tasks k left join public.targets t on t.id=k.target_id
union all
select 'decision',d.id,coalesce(d.project_id,t.project_id),'decision',d.question,
  concat_ws(E'\n',d.question,d.background,d.why_now,'Answer: '||d.answer),
  d.raised_by,d.updated_at,case when d.answered_at is null then 'open' else 'answered' end,
  null,'ledger',null,null,public.fpm_index(question,background||' '||why_now||' '||coalesce(answer,'')||' '||code)
from public.decisions d left join public.targets t on t.id=d.target_id
union all
select 'idea',id,project_id,'idea',left(text,160),text,'ledger',created_at,'saved',null,'ledger',
  null,null,public.fpm_index(text,null) from public.ideas
union all
select 'memory',m.id,m.project_id,m.kind,m.title,m.body,m.source,m.created_at,
  case when replacement.id is null then 'current' else 'superseded' end,m.locator,m.evidence,
  replacement.id,m.supersedes,public.fpm_index(m.title,m.body||' '||coalesce(m.locator,''))
from public.memories m left join public.memories replacement on replacement.supersedes=m.id;

revoke all on public.fpm_records from public, anon, authenticated;
grant select on public.fpm_records to service_role;

-- A filter must resolve to exactly one project. Never fall back to a global read.
create function public.fpm_project(p_ref text) returns uuid language plpgsql stable
set search_path=pg_catalog,public as $$
declare ids uuid[];
begin
  if p_ref is null then return null; end if;
  select array_agg(id) into ids from public.projects
   where id::text=btrim(p_ref) or lower(name)=lower(btrim(p_ref));
  if coalesce(cardinality(ids),0)<>1 then
    raise exception 'Use one exact project name or UUID. Search first to find the project.';
  end if;
  return ids[1];
end $$;

create function public.fpm_search(p_query text, p_project text default null, p_limit int default 6,
  p_kind text default null) returns jsonb language plpgsql stable set search_path=pg_catalog,public as $$
declare
  scope_id uuid := public.fpm_project(p_project);
  q tsquery := plainto_tsquery('simple',public.fpm_terms(p_query));
begin
  if length(p_query)>240 or numnode(q)=0 then raise exception 'Use 1 to 240 characters of keywords.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'id',r.family||':'||r.id, 'kind',r.kind, 'project',p.name,'project_id',r.project_id,
    'title',left(r.title,200),'source',r.source,'updated_at',r.stamp,'state',r.state,
    'evidence',r.evidence,'locator',r.locator,
    'text',left(ts_headline('simple',left(r.body,60000),q,
       'MaxWords=42,MinWords=12,MaxFragments=2,StartSel=[,StopSel=]'),480))
    order by r.score desc,r.stamp desc,r.id)
  from (select v.*, ts_rank_cd(v.terms,q,32) as score from public.fpm_records v
    where v.replaced_by is null and v.terms @@ q
      and (scope_id is null or v.project_id=scope_id) and (p_kind is null or v.kind=p_kind)
    order by score desc,v.stamp desc,v.id limit least(12,greatest(1,p_limit))) r
  left join public.projects p on p.id=r.project_id),'[]'::jsonb);
end $$;

create function public.fpm_fetch(p_id text,p_offset int default 0) returns jsonb
language sql stable set search_path=pg_catalog,public as $$
 select jsonb_build_object(
   'id',p_id,'kind',v.kind,'title',left(v.title,200),'project',p.name,'project_id',v.project_id,
   'source',v.source,'state',v.state,'updated_at',v.stamp,'evidence',v.evidence,'locator',v.locator,
   'replaced_by','memory:'||v.replaced_by,'supersedes','memory:'||v.supersedes,
   'text',substr(v.body,p_offset+1,4000),'offset',p_offset,
   'next_offset',case when length(v.body)>p_offset+4000 then p_offset+4000 end)
 from public.fpm_records v left join public.projects p on p.id=v.project_id
 where v.family=split_part(p_id,':',1) and v.id=split_part(p_id,':',2)::uuid
   and p_offset between 0 and length(v.body)
$$;

-- Atomically record the authenticated source and one audit event. Requests with a
-- key can safely retry. An exact repeat from the same writer is also deduplicated.
create function public.fpm_remember(p_token uuid, p_text text, p_title text, p_kind text,
  p_evidence text, p_project text default null, p_locator text default null,
  p_supersedes uuid default null,p_key text default null)
returns jsonb language plpgsql set search_path=pg_catalog,public as $$
declare
  writer public.api_tokens; prior public.memories; stored public.memories;
  pid uuid := public.fpm_project(p_project); duplicate boolean:=true;
begin
  select * into strict writer from public.api_tokens where id=p_token and revoked_at is null
    and kind='assistant' and not trusted and memory_access in ('contribute','voice') for update;
  if p_key is not null then
    select * into stored from public.memories where token_id=p_token and request_key=p_key;
    if found and (stored.body,stored.title,stored.project_id,stored.kind,stored.evidence,stored.locator,stored.supersedes)
      is distinct from (p_text,p_title,pid,p_kind,p_evidence,p_locator,p_supersedes) then
      raise exception 'This request key already identifies a different record.';
    end if;
  else
    select * into stored from public.memories m where token_id=p_token
      and (m.body,m.title,m.project_id,m.kind,m.evidence,m.locator,m.supersedes)
        is not distinct from (p_text,p_title,pid,p_kind,p_evidence,p_locator,p_supersedes)
      and not exists(select 1 from public.memories n where n.supersedes=m.id)
      order by created_at desc limit 1;
  end if;
  if stored.id is null then
    if p_supersedes is not null then
      select * into prior from public.memories where id=p_supersedes for update;
      if prior.id is null or prior.token_id is distinct from p_token or prior.project_id is distinct from pid
         or prior.kind<>p_kind or exists(select 1 from public.memories where supersedes=prior.id) then
        raise exception 'Only the original writer can revise its current entry within the same project and kind.';
      end if;
    end if;
    insert into public.memories(project_id,kind,title,body,evidence,locator,source,token_id,supersedes,request_key)
      values(pid,p_kind,p_title,p_text,p_evidence,p_locator,writer.source,p_token,p_supersedes,p_key)
      returning * into stored;
    perform public.log_event(writer.source,p_token,'saved','memory',stored.id,'Saved reference memory:'||stored.id);
    duplicate:=false;
  end if;
  return jsonb_build_object('id','memory:'||stored.id,'duplicate',duplicate,'saved_at',stored.created_at,
    'source',stored.source,'kind',stored.kind);
end $$;

-- An assistant can use an idempotent inbox capture without rescheduling on retries.
create function public.fpm_capture(p_token uuid,p_text text,p_project text default null)
returns jsonb language plpgsql set search_path=pg_catalog,public as $$
declare writer public.api_tokens; pid uuid:=public.fpm_project(p_project); tid uuid;
begin
  select * into strict writer from public.api_tokens where id=p_token and revoked_at is null
    and kind='assistant' and not trusted and memory_access in ('contribute','voice') for update;
  if length(btrim(p_text)) not between 1 and 4000 then raise exception 'Invalid capture length.'; end if;
  select id into tid from public.tasks where not done and group_label='inbox' and category='todo'
    and text=p_text and project_id is not distinct from pid and planned_by=writer.source
    and created_at>now()-interval '2 minutes' order by created_at desc limit 1;
  if found then return jsonb_build_object('taskId',tid,'duplicate',true); end if;
  insert into public.tasks(text,group_label,project_id,planned_by) values(p_text,'inbox',pid,writer.source)
    returning id into tid;
  perform public.log_event(writer.source,p_token,'captured','task',tid,p_text);
  return jsonb_build_object('taskId',tid,'duplicate',false);
end $$;

-- A deliberately short, project-only handoff. Always include the latest handoff
-- even when a batch of newer reference documents has just arrived.
create function public.fpm_resume(p_project text) returns jsonb
language plpgsql stable set search_path=pg_catalog,public as $$
declare pid uuid:=public.fpm_project(p_project);
begin
  if pid is null then raise exception 'Choose one project.'; end if;
  return jsonb_build_object(
    'as_of',now(),
    'project',(select jsonb_build_object('id',id,'name',name,'goal',left(goal,400),
        'narrative',left(narrative,600),'people',people[:12],'status',status,'archived',archived)
        from public.projects where id=pid),
    'targets',coalesce((select jsonb_agg(t) from (
      select id,left(title,180) title,due,kind from public.targets where project_id=pid and not done
      order by due nulls last,id limit 8) t),'[]'),
    'open_steps',coalesce((select jsonb_agg(s) from (
      select k.id,left(k.text,220) as text,k.state,left(k.waiting_on,120) waiting_on,
        k.effort_minutes,k.target_id,k.due_date,k.due_kind,k.path_order
      from public.tasks k left join public.targets t on t.id=k.target_id
      where coalesce(k.project_id,t.project_id)=pid and not k.done and k.category='todo'
        and not coalesce(t.done,false)
      order by coalesce(k.due_date,t.due) nulls last,k.target_id,k.path_order,k.created_at,k.id limit 10) s),'[]'),
    'decisions',coalesce((select jsonb_agg(d) from (
      select d.id,left(d.question,180) question,left(d.answer,240) answer,d.answered_at,d.deferred_until
      from public.decisions d left join public.targets t on t.id=d.target_id
      where coalesce(d.project_id,t.project_id)=pid
      order by coalesce(d.answered_at,d.asked_at) desc,d.id limit 5) d),'[]'),
    'memories',coalesce((select jsonb_agg(m) from (
      select 'memory:'||m.id as id,m.kind,m.title,left(m.body,400) as text,m.source,m.created_at as updated_at,
        m.evidence,m.locator
      from public.memories m where m.project_id=pid
        and not exists (select 1 from public.memories v where v.supersedes=m.id)
      order by (m.id=(select h.id from public.memories h where h.kind='handoff' and h.project_id=pid
        and not exists (select 1 from public.memories v where v.supersedes=h.id)
        order by h.created_at desc,h.id limit 1)) desc nulls last,m.created_at desc,m.id limit 6) m),'[]')
  );
end $$;

-- Never grant public access through PostgREST. All functions run as the caller.
do $$
declare f regprocedure;
begin
  for f in select oid::regprocedure from pg_proc
    where pronamespace='public'::regnamespace and proname in
    ('fpm_terms','fpm_people','fpm_index','fpm_project','fpm_search','fpm_fetch','fpm_remember','fpm_capture','fpm_resume')
  loop
    execute format('revoke all on function %s from public,anon,authenticated',f);
    execute format('grant execute on function %s to service_role',f);
  end loop;
end $$;
commit;
