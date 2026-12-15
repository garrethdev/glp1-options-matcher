-- Health data store, part 7: two reads the app server needs now that it is wired in.
--
--   api.consent_status   what a subject has agreed to right now, and the policy versions in force
--   api.list_handoffs    a subject's own open handoffs, for picking up on another device
--
-- Same rules as part 4: security definer, empty search_path, every name spelled out.
-- The lock from part 5 is repeated at the end, because a new function is executable by
-- everyone until it is revoked.

create function api.consent_status(p_subject uuid) returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  perform health.require_subject(p_subject);
  select pg_catalog.jsonb_build_object(
    'policies', coalesce((
      select pg_catalog.jsonb_object_agg(k.kind, k.version)
      from (
        select distinct on (v.kind) v.kind, v.version
        from consent.policy_versions as v
        where v.effective_at <= pg_catalog.now()
        order by v.kind, v.effective_at desc, v.id desc
      ) as k), '{}'::jsonb),
    'active', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'kind', l.kind, 'recipient', l.recipient, 'policy_version', v.version, 'since', l.created_at)
        order by l.kind, l.recipient)
      from (
        select distinct on (e.kind, e.recipient) e.kind, e.recipient, e.action, e.policy_version_id, e.created_at
        from consent.events as e
        where e.subject_id = p_subject
        order by e.kind, e.recipient, e.id desc
      ) as l
      left join consent.policy_versions as v on v.id = l.policy_version_id
      where l.action = 'granted'), '[]'::jsonb),
    'has_email', exists (select 1 from ident.subject_links as s where s.subject_id = p_subject))
  into v_out;
  return v_out;
end
$$;

-- A subject's handoffs that have not expired, newest first. Each row handed out is a read
-- on the audit trail, the same as api.get_handoff.
create function api.list_handoffs(p_subject uuid) returns setof health.handoffs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row health.handoffs;
begin
  perform health.require_subject(p_subject);
  for v_row in
    select h.* from health.handoffs as h
    where h.subject_id = p_subject and h.expires_at > pg_catalog.now()
    order by h.created_at desc
    limit 50
  loop
    perform audit.record('read', 'health', 'handoffs', v_row.id, v_row.subject_id);
    return next v_row;
  end loop;
end
$$;

-- The lock, as in part 5.
do $$
declare
  r text;
  grantees text[] := array['public'];
begin
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if exists (select 1 from pg_catalog.pg_roles where rolname = r) then
      grantees := grantees || r;
    end if;
  end loop;
  foreach r in array grantees loop
    execute format('revoke all on all functions in schema api from %s', r);
  end loop;
end
$$;
grant execute on all functions in schema api to matcher_api;
