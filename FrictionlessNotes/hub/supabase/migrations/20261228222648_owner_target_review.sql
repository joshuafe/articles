-- Operator-only. Run once per explicit owner decision after showing the full
-- proposed outcome and steps. Supply the reviewed JSON verbatim as a parameter.
-- No assistant grants. Captures and existing targets are never edited here.
create function fpm_admin.review_target(p_id uuid, p_reviewed jsonb, p_action text)
returns jsonb language plpgsql security invoker set search_path = pg_catalog as $$
declare
  pr public.proposals;
  c jsonb;
  title_text text;
  project_name text;
  pid uuid;
  tid uuid;
  outcome public.proposal_status;
  steps jsonb;
  step jsonb;
  tasks jsonb := '[]';
  batch jsonb := '{}';
  deadline date;
  deadline_type text;
begin
  if p_action is null or p_action not in ('accept','reject') then
    raise exception 'Specify accept or reject.';
  end if;
  select * into pr from public.proposals where id=p_id for update;
  if not found or pr.kind<>'add_target' or pr.target_id is not null or pr.task_id is not null
     or pr.status<>'pending' or pr.expires_at<=clock_timestamp() then
    raise exception 'Expected one pending, unexpired new target.';
  end if;
  c := pr.change;
  if p_reviewed is distinct from c then raise exception 'Proposal changed. Review it again.'; end if;
  title_text := btrim(c->>'title');
  project_name := btrim(c->>'project');
  if jsonb_typeof(c)<>'object' or c - array['title','kind','due','project','why','steps','effort_minutes'] <> '{}'
     or jsonb_typeof(c->'title') is distinct from 'string' or title_text !~ '[^[:space:]]'
     or (c ? 'project' and (jsonb_typeof(c->'project')<>'string' or project_name !~ '[^[:space:]]'))
     or (c ? 'why' and jsonb_typeof(c->'why')<>'string')
     or (c ? 'steps' and jsonb_typeof(c->'steps')<>'array')
     or (c ? 'due' and (jsonb_typeof(c->'due')<>'string' or c->>'due' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')) then
    raise exception 'Invalid new target.';
  end if;
  deadline := (c->>'due')::date;
  deadline_type := coalesce(c->>'kind',case when deadline is null then 'none' else 'goal' end);
  if (c ? 'kind' and jsonb_typeof(c->'kind')<>'string')
     or (deadline is null and deadline_type<>'none')
     or (deadline is not null and deadline_type not in ('goal','hard')) then
    raise exception 'Check the proposed date and deadline type.';
  end if;

  steps := coalesce(nullif(c->'steps','[]'),jsonb_build_array(jsonb_build_object('text',title_text)));
  if c ? 'effort_minutes' then
    if (steps->0) ? 'effort_minutes' then raise exception 'Two first-step estimates.'; end if;
    steps := jsonb_set(steps,'{0,effort_minutes}',c->'effort_minutes');
  end if;
  if p_action='accept' then tid := gen_random_uuid(); end if;
  for step in select value from jsonb_array_elements(steps) loop
    if jsonb_typeof(step)<>'object' or step - array['text','effort_minutes','lead_days','milestone','needs_you'] <> '{}'
       or jsonb_typeof(step->'text') is distinct from 'string' or step->>'text' !~ '[^[:space:]]'
       or jsonb_typeof(step->'milestone')<>'boolean' or jsonb_typeof(step->'needs_you')<>'boolean'
       or jsonb_typeof(step->'effort_minutes')<>'number' or step->>'effort_minutes' !~ '^[0-9]+$'
       or jsonb_typeof(step->'lead_days')<>'number' or step->>'lead_days' !~ '^[0-9]+$' then
      raise exception 'Invalid proposed step.';
    end if;
    tasks := tasks || jsonb_build_object('id',gen_random_uuid(),'text',btrim(step->>'text'),
      'target_id',tid,'path_order',jsonb_array_length(tasks),'planned_by','owner',
      'effort_minutes',(step->>'effort_minutes')::int,'lead_days',(step->>'lead_days')::int,
      'milestone',step->'milestone','needs_you',step->'needs_you');
  end loop;

  if p_action='accept' then
    -- Serialize the lookup and creation of names, which lack unique indexes.
    lock table public.projects, public.targets in share row exclusive mode;
    if deadline < (select (clock_timestamp() at time zone timezone)::date from public.settings where id=1) then
      raise exception 'That proposed date has passed.';
    end if;
    if exists(select from public.targets where not done and lower(btrim(title))=lower(title_text)) then
      raise exception 'An open target already has that title.';
    end if;
    if project_name is not null then
      begin
        select id into strict pid from public.projects where lower(btrim(name))=lower(project_name);
        if exists(select from public.projects where id=pid and (archived or status='done')) then
          raise exception 'Review the closed project first.';
        end if;
      exception
        when too_many_rows then raise exception 'More than one project has that name.';
        when no_data_found then
          pid := gen_random_uuid();
          batch := jsonb_build_object('projects',jsonb_build_array(jsonb_build_object('id',pid,'name',project_name)));
      end;
      select jsonb_agg(value || jsonb_build_object('project_id',pid) order by n)
        into tasks from jsonb_array_elements(tasks) with ordinality as s(value,n);
    end if;
    batch := batch || jsonb_build_object('targets',jsonb_build_array(jsonb_build_object(
      'id',tid,'project_id',pid,'title',title_text,'kind',deadline_type,'due',deadline,
      'why_it_matters',c->>'why')),'tasks',tasks);
    perform public.apply_changes(batch,'owner',null);
    outcome := 'accepted';
  else
    outcome := 'rejected';
  end if;
  update public.proposals set status=outcome,resolved_at=clock_timestamp()
    where id=p_id and status='pending' and expires_at>clock_timestamp();
  if not found then raise exception 'Proposal expired during review.'; end if;
  perform public.log_event('owner',null,outcome::text,'proposal',p_id,title_text,
    jsonb_build_object('proposed_by',pr.source,'target_id',tid,'project_id',pid));
  return jsonb_build_object('proposal_id',p_id,'status',outcome,'target_id',tid,'project_id',pid,
    'title',title_text,'due',deadline,'kind',deadline_type,'steps_added',case when tid is null then 0 else jsonb_array_length(tasks) end);
end $$;
revoke all on function fpm_admin.review_target(uuid,jsonb,text) from public, anon, authenticated, service_role;
