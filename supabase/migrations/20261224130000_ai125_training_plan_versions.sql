-- Immutable training-plan snapshots. Existing health_plans remain untouched.
create function public.valid_training_sessions(p_sessions jsonb, p_start date, p_end date)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  s jsonb;
  l jsonb;
  seen uuid[] := '{}';
  session_id uuid;
  scheduled date;
  load_value numeric;
begin
  if jsonb_typeof(p_sessions) is distinct from 'array' then return false; end if;
  if jsonb_array_length(p_sessions) = 0 then return false; end if;
  for s in select value from jsonb_array_elements(p_sessions) loop
    if jsonb_typeof(s) is distinct from 'object'
      or s - array['id','scheduledOn','workoutType','targetDurationMinutes','targetLoad'] <> '{}'::jsonb
      or jsonb_typeof(s->'id') is distinct from 'string'
      or jsonb_typeof(s->'scheduledOn') is distinct from 'string'
      or (s->>'scheduledOn') !~ '^\d{4}-\d{2}-\d{2}$'
      or coalesce(s->>'workoutType','') not in ('run','strength','cross_training','mobility','recovery','other')
      or jsonb_typeof(s->'targetDurationMinutes') is distinct from 'number'
      or (s->>'targetDurationMinutes') !~ '^[0-9]+$'
      or (s->>'targetDurationMinutes')::numeric not between 1 and 1440
      or not (s ? 'targetLoad') then return false; end if;
    session_id := (s->>'id')::uuid;
    scheduled := (s->>'scheduledOn')::date;
    if session_id = any(seen) or scheduled not between p_start and p_end then return false; end if;
    seen := array_append(seen,session_id);
    l := s->'targetLoad';
    if l <> 'null'::jsonb then
      if jsonb_typeof(l) is distinct from 'object'
        or l - array['value','unit'] <> '{}'::jsonb
        or jsonb_typeof(l->'value') is distinct from 'number'
        or coalesce(l->>'unit','') not in ('rpe','km','kg','training_load') then return false; end if;
      load_value := (l->>'value')::numeric;
      if load_value < 0 or (l->>'unit' = 'rpe' and load_value > 10) then return false; end if;
    end if;
  end loop;
  return true;
exception when invalid_text_representation or datetime_field_overflow or numeric_value_out_of_range then
  return false;
end;
$$;
revoke all on function public.valid_training_sessions(jsonb,date,date) from public, anon, authenticated;
grant execute on function public.valid_training_sessions(jsonb,date,date) to service_role;

create table public.health_training_plan_versions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  plan_id uuid not null,
  version integer not null check (version > 0),
  supersedes_version_id uuid,
  kind text not null check (kind in ('weekly','monthly','running_block','quarterly')),
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  timezone text not null default 'Europe/London' check (timezone = 'Europe/London'),
  source_kind text not null check (source_kind in ('manual','manager')),
  source_id uuid not null,
  sessions jsonb not null check (public.valid_training_sessions(sessions, starts_on, ends_on)),
  created_at timestamptz not null default now(),
  unique(user_id,plan_id,version),
  unique(id,user_id,plan_id),
  foreign key (supersedes_version_id,user_id,plan_id)
    references public.health_training_plan_versions(id,user_id,plan_id),
  check ((version = 1) = (supersedes_version_id is null)),
  check (supersedes_version_id is distinct from id),
  check (source_kind <> 'manual' or source_id = user_id)
);

create function public.enforce_training_plan_version() returns trigger
language plpgsql set search_path = '' as $$
declare prior public.health_training_plan_versions%rowtype;
begin
  if tg_op = 'UPDATE' then raise exception 'training_plan_version_immutable'; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text || ':' || new.plan_id::text, 0));
  if new.source_kind = 'manager' and not exists (
    select from public.workflow_runs r where r.id = new.source_id and r.user_id = new.user_id
  ) then raise exception 'training_plan_source_owner_mismatch'; end if;
  if new.version > 1 then
    select * into prior from public.health_training_plan_versions
      where id = new.supersedes_version_id and user_id = new.user_id and plan_id = new.plan_id;
    if not found or prior.version <> new.version - 1 then
      raise exception 'training_plan_version_link_invalid';
    end if;
    if exists (
      select from public.health_training_plan_versions v
      cross join lateral jsonb_array_elements(v.sessions) old_session
      join lateral jsonb_array_elements(new.sessions) new_session
        on old_session->>'id' = new_session->>'id'
      where v.user_id = new.user_id and v.plan_id = new.plan_id
    ) then raise exception 'training_expected_session_id_reused'; end if;
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_training_plan_version() from public, anon, authenticated, service_role;
create trigger enforce_training_plan_version before insert or update on public.health_training_plan_versions
  for each row execute function public.enforce_training_plan_version();

alter table public.health_training_plan_versions enable row level security;
create policy own_training_plan_versions on public.health_training_plan_versions
  for select to authenticated using (user_id = auth.uid() and public.is_allowed_aal2());
revoke all on public.health_training_plan_versions from public, anon, authenticated, service_role;
grant select on public.health_training_plan_versions to authenticated;
grant select, insert on public.health_training_plan_versions to service_role;
