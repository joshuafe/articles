-- Read the project wall: the current register, open tasks, deadlines, papers and ideas.
-- One read-only statement. Run it as the hub owner. It changes nothing.
-- Guide: docs/PROJECT-WALL.md
with cur as (
  select kind, title, body, locator, stamp from public.fpm_records
  where family = 'memory' and replaced_by is null
), wall as (
  select body, stamp from cur
  where kind = 'document' and title = 'Project register' order by stamp desc limit 1
)
select jsonb_build_object(
  'updated_at', (select stamp from wall),
  'register', (select body from wall),
  'open_tasks', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'text', text, 'due', due_date) order by created_at desc)
    from public.tasks where not done and category = 'todo' and target_id is null), '[]'),
  'deadlines', coalesce((select jsonb_agg(jsonb_build_object('title', title, 'due', due, 'kind', kind) order by due)
    from public.targets where not done), '[]'),
  'papers', coalesce((select jsonb_agg(jsonb_build_object('title', title, 'link', locator) order by stamp desc)
    from cur where kind = 'document' and title like 'Paper:%'), '[]'),
  'ideas', coalesce((select jsonb_agg(title order by stamp desc)
    from public.fpm_records where replaced_by is null
      and (kind = 'idea' or (kind = 'note' and title ilike 'Idea:%'))), '[]')
) as wall;
