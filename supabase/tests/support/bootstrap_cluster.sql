-- Test only. Makes a plain Postgres look enough like a Supabase project for the migrations:
-- the three built-in API roles, and a non superuser owner called postgres that applies them.
-- Run as a superuser against the maintenance database. Never run against a real project.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'postgres') then
    create role postgres nosuperuser createrole createdb bypassrls nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
end
$$;
