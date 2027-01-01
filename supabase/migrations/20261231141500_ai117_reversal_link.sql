-- Competing approved requests cannot both claim the same compensation.
create unique index planner_one_active_inverse on public.execution_requests
 (user_id, (typed_parameters->>'reversesReceiptId'))
 where typed_parameters ? 'reversesReceiptId'
   and command_type in ('google_task_delete','google_task_update','google_calendar_event_delete','google_calendar_event_update')
   and status in ('running','succeeded','waiting_for_dependency');

-- Evidence is not execution authority. An inverse must enter as a new approved proposal.
create function public.planner_inverse_snapshot(p_user uuid,p_receipt uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
    'reversesReceiptId',r.id,'resourceId',e.resource_id,'providerObjectId',e.provider_id,
    'operation',case e.operation when 'google_task_create' then 'google_task_delete'
      when 'google_calendar_event_create' then 'google_calendar_event_delete' else e.operation end,
    'before',e.after_state,'after',e.before_state)
 from public.execution_receipts r join planner_private.provider_evidence e
   on e.user_id=r.user_id and e.request_id=r.execution_request_id and e.id::text=r.result->>'resultReference'
 where r.id=p_receipt and r.user_id=p_user and r.kind='succeeded' and e.outcome='succeeded'
   and e.operation in ('google_task_create','google_task_update','google_calendar_event_create','google_calendar_event_update')
   and not exists(select 1 from public.execution_requests undo
     where undo.user_id=p_user and undo.typed_parameters->>'reversesReceiptId'=r.id::text
       and undo.status in ('succeeded','waiting_for_dependency'))
$$;
revoke all on function public.planner_inverse_snapshot(uuid,uuid) from public,anon,authenticated;
grant execute on function public.planner_inverse_snapshot(uuid,uuid) to service_role;
