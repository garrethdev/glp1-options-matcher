-- Test only. Small assert helpers in a throwaway schema. Not part of the migrations.
create schema t;
grant usage on schema t to public;

create function t.ok(p_pass boolean, p_label text) returns void
language plpgsql as $$
begin
  if p_pass is not true then
    raise exception 'FAILED: %', p_label;
  end if;
  raise notice 'ok - %', p_label;
end
$$;

-- Runs a statement as the current role and expects an error whose message matches p_like.
create function t.throws(p_sql text, p_like text, p_label text) returns void
language plpgsql as $$
declare
  v_err text;
begin
  begin
    execute p_sql;
  exception when others then
    v_err := sqlerrm;
  end;
  if v_err is null then
    raise exception 'FAILED: % (no error was raised)', p_label;
  end if;
  if v_err not like p_like then
    raise exception 'FAILED: % (got: %)', p_label, v_err;
  end if;
  raise notice 'ok - %', p_label;
end
$$;

-- A stand in for ciphertext: the version byte 0x01, then filler.
create function t.ct(p_fill text default 'ab') returns bytea
language sql as $$
  select '\x01'::bytea || decode(repeat(p_fill, 40), 'hex');
$$;

create function t.seed_policies() returns void
language sql as $$
  insert into consent.policy_versions (kind, version, text_sha256)
  select k, 'v1', sha256(convert_to(k, 'UTF8'))
  from unnest(array['collect_health', 'share_health', 'reminder_email', 'marketing_email']) as k
  on conflict do nothing;
$$;

-- A subject that has agreed to collection.
create function t.subject_with_consent() returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  perform t.seed_policies();
  v := api.create_subject();
  perform api.record_consent(v, 'collect_health', 'v1');
  return v;
end
$$;
