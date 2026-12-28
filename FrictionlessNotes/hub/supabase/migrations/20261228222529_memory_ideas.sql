-- Ideas stay outside the task list. Preserve all historical IDs, source text,
-- kinds and revision chains, including notes explicitly titled "Idea: ...".
set local lock_timeout = '3s';
alter table public.memories
  drop constraint memories_kind_check,
  add constraint memories_kind_check
    check (kind in ('note','fact','preference','decision_note','handoff','document','idea'));

-- Reuse the existing search signature, grants and invoker permissions. Only a
-- literal "*" with kind=idea can browse without keywords. Keep the keyword
-- branch separate so its GIN index predicates remain usable with cached plans.
create or replace function public.fpm_search(p_query text, p_project text default null, p_limit int default 6,
  p_kind text default null) returns jsonb language plpgsql stable security invoker set search_path=pg_catalog,public as $$
declare
  scope_id uuid := public.fpm_project(p_project);
  q tsquery;
begin
  if p_kind='idea' and btrim(p_query)='*' then
    return coalesce((select jsonb_agg(jsonb_build_object(
      'id',r.family||':'||r.id,'kind',r.kind,'project',p.name,'project_id',r.project_id,
      'title',left(r.title,200),'source',r.source,'updated_at',r.stamp,'state',r.state,
      'evidence',r.evidence,'locator',r.locator,'text',left(r.body,180))
      order by r.stamp desc,r.id,r.family)
    from (select v.* from public.fpm_records v
      where v.replaced_by is null and (scope_id is null or v.project_id=scope_id)
        and (v.kind='idea' or (v.kind='note' and v.title ~* '^[[:space:]]*idea[[:space:]]*:'))
      order by v.stamp desc,v.id,v.family limit least(50,greatest(1,p_limit))) r
    left join public.projects p on p.id=r.project_id),'[]'::jsonb);
  end if;
  q := plainto_tsquery('simple',public.fpm_terms(p_query));
  if length(p_query)>240 or numnode(q)=0 then raise exception 'Use 1 to 240 characters of keywords.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'id',r.family||':'||r.id, 'kind',r.kind, 'project',p.name,'project_id',r.project_id,
    'title',left(r.title,200),'source',r.source,'updated_at',r.stamp,'state',r.state,
    'evidence',r.evidence,'locator',r.locator,
    'text',left(ts_headline('simple',left(r.body,60000),q,
       'MaxWords=42,MinWords=12,MaxFragments=2,StartSel=[,StopSel=]'),480))
    order by r.score desc,r.stamp desc,r.id)
  from (select v.*, ts_rank_cd(v.terms,q,32) as score from public.fpm_records v
    where v.replaced_by is null and v.terms @@ q and (scope_id is null or v.project_id=scope_id)
      and (p_kind is null or v.kind=p_kind
        or (p_kind='idea' and v.kind='note' and v.title ~* '^[[:space:]]*idea[[:space:]]*:'))
    order by score desc,v.stamp desc,v.id limit least(12,greatest(1,p_limit))) r
  left join public.projects p on p.id=r.project_id),'[]'::jsonb);
end $$;
