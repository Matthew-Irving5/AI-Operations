-- Outcome revisions are append-only and tied to an immutable expected session.
alter table public.health_training_plan_versions
  add constraint health_training_plan_versions_id_user_key unique (id,user_id);

create table public.health_training_session_outcomes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  plan_version_id uuid not null,
  expected_session_id uuid not null,
  revision integer not null check (revision > 0),
  supersedes_outcome_id uuid,
  status text not null check (status in ('completed','skipped','rescheduled','missed','unknown')),
  actual_id uuid,
  observed_at timestamptz,
  duration_minutes integer check (duration_minutes between 1 and 1440),
  load_value numeric,
  load_unit text,
  rescheduled_to date,
  source_kind text not null check (source_kind in ('manual','health_sample')),
  source_id uuid not null,
  manual_override boolean not null default false,
  recorded_at timestamptz not null default now(),
  unique (user_id,plan_version_id,expected_session_id,revision),
  unique (id,user_id,plan_version_id,expected_session_id),
  foreign key (plan_version_id,user_id)
    references public.health_training_plan_versions(id,user_id),
  foreign key (supersedes_outcome_id,user_id,plan_version_id,expected_session_id)
    references public.health_training_session_outcomes(id,user_id,plan_version_id,expected_session_id),
  check ((revision = 1) = (supersedes_outcome_id is null)),
  check (supersedes_outcome_id is distinct from id),
  check ((status = 'completed') = (actual_id is not null)),
  check ((actual_id is null and observed_at is null and duration_minutes is null)
    or (actual_id is not null and observed_at is not null and duration_minutes is not null)),
  check (observed_at is null or observed_at <= recorded_at),
  check ((status = 'rescheduled') = (rescheduled_to is not null)),
  check ((load_value is null) = (load_unit is null)),
  check (load_value is null or (actual_id is not null and load_value >= 0
    and load_value < 'Infinity'::numeric and load_unit in ('rpe','km','kg','training_load')
    and (load_unit <> 'rpe' or load_value <= 10))),
  check (source_kind <> 'manual' or source_id = user_id),
  check (source_kind <> 'health_sample' or status = 'completed'),
  check (manual_override = (revision > 1)),
  check (not manual_override or source_kind = 'manual')
);

create function public.enforce_training_session_outcome() returns trigger
language plpgsql security definer set search_path = '' as $$
declare prior public.health_training_session_outcomes%rowtype;
begin
  if tg_op = 'UPDATE' then raise exception 'training_outcome_immutable'; end if;
  perform pg_advisory_xact_lock(hashtextextended(
    new.user_id::text || ':' || new.plan_version_id::text || ':' || new.expected_session_id::text, 0));
  if not exists (
    select from public.health_training_plan_versions v,
      lateral jsonb_array_elements(v.sessions) s
    where v.id = new.plan_version_id and v.user_id = new.user_id
      and s->>'id' = new.expected_session_id::text
  ) then raise exception 'training_expected_session_not_found'; end if;
  if new.source_kind = 'health_sample' and not exists (
    select from public.health_samples s where s.id = new.source_id and s.user_id = new.user_id
      and s.deleted_at is null
  ) then raise exception 'training_sample_owner_mismatch'; end if;
  if new.revision > 1 then
    select * into prior from public.health_training_session_outcomes
      where id = new.supersedes_outcome_id and user_id = new.user_id
        and plan_version_id = new.plan_version_id and expected_session_id = new.expected_session_id;
    if not found or prior.revision <> new.revision - 1 or prior.recorded_at > new.recorded_at then
      raise exception 'training_outcome_revision_invalid';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_training_session_outcome() from public, anon, authenticated, service_role;
create trigger enforce_training_session_outcome before insert or update on public.health_training_session_outcomes
  for each row execute function public.enforce_training_session_outcome();

alter table public.health_training_session_outcomes enable row level security;
create policy own_training_session_outcomes on public.health_training_session_outcomes
  for select to authenticated using (user_id = auth.uid() and public.is_allowed_aal2());
revoke all on public.health_training_session_outcomes from public, anon, authenticated, service_role;
grant select on public.health_training_session_outcomes to authenticated;
grant select, insert on public.health_training_session_outcomes to service_role;
