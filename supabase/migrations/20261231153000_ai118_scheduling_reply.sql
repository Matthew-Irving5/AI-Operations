create or replace function public.finalize_inter_agent_destination_run()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.inter_agent_requests;
  v_report public.reports;
  v_status text;
  v_reply jsonb;
begin
  select * into v_request
  from public.inter_agent_requests
  where destination_run_id = new.id
  for update;
  if not found or v_request.status in ('completed','rejected','failed','cancelled') then return new; end if;
  v_status := case when new.status = 'succeeded' then 'completed' when new.status = 'cancelled' then 'rejected' else 'failed' end;
  if v_status = 'completed' then
    select * into v_report from public.reports
    where run_id = new.id and user_id = new.user_id
    order by created_at desc limit 1;
    if not found then v_status := 'failed'; end if;
  end if;
  -- A report describes a proposal. Only the canonical receipt can confirm a write.
  if v_status='completed' and v_request.destination_manager_code='personal'
    and v_request.required_output_contract->>'kind'='planner_schedule_v1' then
    return new;
  end if;
  v_reply := jsonb_build_object(
    'contractVersion',1,
    'id',gen_random_uuid(),
    'userId',v_request.user_id,
    'requestId',v_request.id,
    'managerCode',v_request.destination_manager_code,
    'kind',v_status,
    'output',case when v_status = 'completed' then jsonb_build_object(
      'reportId',v_report.id,'title',left(v_report.title,200),'summary',left(v_report.summary,4000)
    ) else jsonb_build_object(
      'errorCode',case when new.status = 'succeeded' then 'inter_agent_result_missing' else coalesce(new.error_code,'inter_agent_destination_failed') end
    ) end,
    'resultReference',case when v_status = 'completed' then v_report.id else null end,
    'evidenceReferenceIds',to_jsonb(v_request.context_evidence_ids),
    'createdAt',clock_timestamp(),
    'correlationId',v_request.correlation_id
  );
  perform public.complete_inter_agent_request(v_request.id,v_reply,v_status,clock_timestamp());
  return new;
end;
$$;


create or replace function planner_private.guard_handoff() returns trigger
language plpgsql security definer set search_path='' as $$
declare h public.inter_agent_requests;
begin
 if new.workflow_run_id is null then return new; end if;
 select * into h from public.inter_agent_requests where destination_run_id=new.workflow_run_id
   and required_output_contract->>'kind'='planner_schedule_v1' for update;
 if not found then return new; end if;
 if h.user_id<>new.user_id or h.destination_manager_code<>'personal' or h.source_manager_code not in ('health','travel')
   or h.status not in ('accepted','running') or h.deadline_at<=now()
   or new.interpreting_manager_code<>'personal' or h.correlation_id<>new.correlation_id
   or new.typed_parameters is distinct from h.required_output_contract->'constraints'
   or new.command_type is distinct from new.typed_parameters->>'operation'
   or new.command_type not in ('google_task_create','google_task_update','google_task_complete',
     'google_calendar_event_create','google_calendar_event_update')
   or (new.typed_parameters ? 'reversesReceiptId' and new.command_type not in ('google_task_update','google_calendar_event_update'))
   or exists(select 1 from public.execution_requests e where e.workflow_run_id=new.workflow_run_id and e.id<>new.id)
 then raise exception 'planner_handoff_mismatch'; end if;
 return new;
end $$;
revoke all on function planner_private.guard_handoff() from public,anon,authenticated,service_role;
create trigger guard_scheduling_handoff before insert or update of status on public.execution_requests
 for each row when (new.status in ('queued','running')) execute function planner_private.guard_handoff();

create or replace function planner_private.reply_to_specialist() returns trigger
language plpgsql security definer set search_path='' as $$
declare h public.inter_agent_requests; r public.execution_requests; e planner_private.provider_evidence;
 report_id uuid; ok boolean; state text; outcome text;
begin
 select * into r from public.execution_requests where id=new.execution_request_id and user_id=new.user_id;
 select * into h from public.inter_agent_requests where destination_run_id=r.workflow_run_id
  and user_id=new.user_id and required_output_contract->>'kind'='planner_schedule_v1' for update;
 if not found or h.status not in ('accepted','running') then return new; end if;
 select id into report_id from public.reports where run_id=h.destination_run_id and user_id=h.user_id order by created_at desc limit 1;
 select * into e from planner_private.provider_evidence where request_id=r.id and user_id=h.user_id;
 ok:=coalesce(new.kind='succeeded' and report_id is not null and e.outcome='succeeded'
  and e.id::text=new.result->>'resultReference' and e.provider_id is not null and e.operation=r.command_type,false);
 state:=case when ok then 'completed' else 'failed' end;
 outcome:=case when ok and r.typed_parameters ? 'reversesReceiptId' then 'reversed'
   when ok then 'succeeded' when new.kind='waiting_for_dependency' then 'reconciliation_required'
   when new.kind='cancelled' then 'cancelled' else 'failed' end;
 perform public.complete_inter_agent_request(h.id,jsonb_build_object(
   'contractVersion',1,'id',gen_random_uuid(),'userId',h.user_id,'requestId',h.id,'managerCode','personal',
   'kind',state,'correlationId',h.correlation_id,'evidenceReferenceIds',to_jsonb(h.context_evidence_ids),
   'resultReference',case when ok then report_id end,
   'output',jsonb_build_object('status',outcome,'providerId',case when ok then e.provider_id end,
    'receiptId',new.id,'correlationId',h.correlation_id,'operation',r.command_type,
    'reversesReceiptId',r.typed_parameters->>'reversesReceiptId',
    'errorCode',case when not ok then 'planner_provider_unconfirmed' end)),state,clock_timestamp());
 return new;
end $$;
revoke all on function planner_private.reply_to_specialist() from public,anon,authenticated,service_role;
create trigger reply_to_scheduling_specialist after insert on public.execution_receipts
 for each row execute function planner_private.reply_to_specialist();
