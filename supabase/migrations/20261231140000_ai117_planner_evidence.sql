-- Retain readback before terminal settlement, even when approval expires in flight.
create schema planner_private;
revoke all on schema planner_private from public,anon,authenticated,service_role;
create table planner_private.provider_evidence (
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null unique references public.execution_requests(id),
 user_id uuid not null,
 operation text not null,
 resource_id text not null,
 provider_id text,
 outcome text not null check (outcome in ('succeeded','failed','unknown')),
 before_state jsonb,
 after_state jsonb,
 created_at timestamptz not null default now(),
 check (outcome <> 'succeeded' or provider_id is not null)
);
alter table planner_private.provider_evidence enable row level security;
revoke all on planner_private.provider_evidence from public,anon,authenticated,service_role;

create function public.record_planner_evidence(p_user uuid,p_request uuid,p_claim uuid,p_outcome text,p_provider text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
 r public.execution_requests;
 e planner_private.provider_evidence;
 a jsonb;
begin
 select * into r from public.execution_requests where id=p_request and user_id=p_user
   and status='running' and claim_token=p_claim and execution_mode='execute'
   and attempt_count=1 and cancelled_at is null for update;
 a:=r.typed_parameters;
 if r.id is null or r.command_type not in ('google_task_create','google_task_complete','google_task_delete',
    'google_task_update','google_calendar_event_create','google_calendar_event_update','google_calendar_event_delete')
    or r.command_type is distinct from a->>'operation'
    or r.idempotency_key is distinct from a->>'idempotencyKey'
    or nullif(btrim(a->>'resourceId'),'') is null or not (a ?& array['before','after','providerObjectId'])
    or p_outcome is null or p_outcome not in ('succeeded','failed','unknown')
    or (p_outcome='succeeded' and p_provider is null)
    or (p_provider is not null and (length(p_provider) not between 1 and 1024 or p_provider<>btrim(p_provider)))
    or (a->>'providerObjectId' is not null and p_provider is distinct from a->>'providerObjectId')
 then raise exception 'planner_evidence_invalid'; end if;
 select * into e from planner_private.provider_evidence where request_id=r.id;
 if found then
   if e.outcome is distinct from p_outcome or e.provider_id is distinct from p_provider
     then raise exception 'planner_evidence_conflict'; end if;
   return e.id;
 end if;
 insert into planner_private.provider_evidence(request_id,user_id,operation,resource_id,provider_id,outcome,before_state,after_state)
 values(r.id,r.user_id,r.command_type,a->>'resourceId',p_provider,p_outcome,a->'before',
   case when p_outcome='succeeded' then a->'after' end)
 returning * into e;
 return e.id;
end $$;
revoke all on function public.record_planner_evidence(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.record_planner_evidence(uuid,uuid,uuid,text,text) to service_role;
