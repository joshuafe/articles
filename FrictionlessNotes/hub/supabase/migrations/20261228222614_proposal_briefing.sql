-- Keep the original adapter's writer permissions, validation, and receipts.
-- All new behavior is private, read-only and independent of planner state.
alter function fpm_admin.chatgpt(text,jsonb) rename to chatgpt_base;
revoke all on function fpm_admin.chatgpt_base(text,jsonb) from public,anon,authenticated,service_role;

create function fpm_admin.chatgpt(op text,a jsonb default '{}'::jsonb)
returns jsonb language plpgsql security invoker set search_path=pg_catalog as $$
declare
  result jsonb;
  queue jsonb;
  recent jsonb;
  idea_count integer;
begin
  if op='proposal' then
    if jsonb_typeof(a) is distinct from 'object' or a - 'id' <> '{}'::jsonb
       or coalesce(a->>'id','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
      raise exception 'Supply one full proposal ID.';
    end if;
    select jsonb_build_object('id',id,'kind',kind,'change',change,'source',source,'evidence',evidence,
        'expires_at',expires_at,'status',case when status='pending' and expires_at<=now()
            then 'expired' else status::text end) into result
      from public.proposals where id=(a->>'id')::uuid;
    if result is null then raise exception 'No matching proposal.'; end if;
    return result;
  end if;
  if op='search' and a->>'kind'='idea' and btrim(a->>'query')='*' then
    return public.fpm_search('*',a->>'project',50,'idea');
  end if;
  result := fpm_admin.chatgpt_base(op,a);
  if op <> 'now' then return result; end if;

  -- A proposal can be past its cutoff before the scheduled cleanup runs.
  with pending as (
    select p.id,p.kind,p.source,p.expires_at,
      left(coalesce(nullif(p.change->>'title',''),t.title,s.text,p.change->>'text',p.kind),180) as title,
      left(p.change->>'project',120) as project,
      case when p.change->>'due' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then p.change->>'due' end as proposed_due,
      p.change->>'kind' as proposed_kind,
      case when jsonb_typeof(p.change->'steps')='array' then jsonb_array_length(p.change->'steps') end as step_count
    from public.proposals p
    left join public.targets t on t.id=p.target_id
    left join public.tasks s on s.id=p.task_id
    where p.status='pending' and p.expires_at>now()
  )
  select jsonb_build_object(
    'count',(select count(*) from pending),
    'first_expiry',(select min(expires_at) from pending),
    'items',coalesce((select jsonb_agg(x order by x.proposed_due nulls last,x.expires_at,x.id)
       from (select * from pending order by proposed_due nulls last,expires_at,id limit 12)x),'[]'::jsonb))
  into queue;

  -- Give a title to memory references without putting note text into events.
  select coalesce(jsonb_agg(case when m.id is null then e.item else
      e.item || jsonb_build_object('summary',left(m.title,160),'memory_kind',m.kind) end
      order by e.ord),'[]'::jsonb)
    into recent from jsonb_array_elements(result->'latest') with ordinality e(item,ord)
    left join public.memories m on e.item->>'entity'='memory' and m.id=(e.item->>'entity_id')::uuid;
  select (select count(*) from public.ideas) + count(*) into idea_count
    from public.memories m where
      (m.kind='idea' or (m.kind='note' and m.title ~* '^[[:space:]]*idea[[:space:]]*:'))
      and not exists (select 1 from public.memories n where n.supersedes=m.id);
  return result || jsonb_build_object('pending_proposals',queue,'latest',recent,'ideas',
     jsonb_build_object('count',idea_count,'browse',jsonb_build_object('kind','idea','query','*')));
end $$;
revoke all on function fpm_admin.chatgpt(text,jsonb) from public,anon,authenticated,service_role;
