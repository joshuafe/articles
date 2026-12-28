-- These existing row triggers use only built-in operators and functions.
-- Pin name resolution regardless of the calling session's search path.
alter function public.bump_version() set search_path = pg_catalog;
alter function public.set_updated_at() set search_path = pg_catalog;
