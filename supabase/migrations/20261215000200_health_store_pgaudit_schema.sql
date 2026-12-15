-- Health data store, part 8: keep pgaudit out of the public schema.
--
-- Part 3 switches pgaudit on where the host offers it. On Supabase a bare "create extension"
-- lands in public, which the Data API exposes, so the extension's two event trigger functions
-- show up as callable there. Supabase keeps extensions in a schema called extensions. Where
-- that schema exists and pgaudit sits in public, move it. Nothing else changes: the per role
-- logging set in part 3 is stored on the roles and stays.

do $$
begin
  if not exists (select 1 from pg_catalog.pg_namespace where nspname = 'extensions') then
    return;
  end if;
  if exists (
    select 1
    from pg_catalog.pg_extension as e
    join pg_catalog.pg_namespace as n on n.oid = e.extnamespace
    where e.extname = 'pgaudit' and n.nspname = 'public') then
    begin
      execute 'alter extension pgaudit set schema extensions';
    exception when others then
      raise notice 'pgaudit could not be moved out of public (%). See docs/DATABASE.md.', sqlerrm;
    end;
  end if;
end
$$;
