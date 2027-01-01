create function public.planner_approval_expiry(p_user uuid,p_request uuid)
returns timestamptz language sql stable security definer set search_path='' as $$
 select a.expires_at from public.execution_requests r
 join public.approvals a on a.id=r.approval_id and a.action_id=r.action_id and a.user_id=r.user_id
 join public.actions x on x.id=r.action_id and x.user_id=r.user_id
 where r.id=p_request and r.user_id=p_user and r.status='running' and r.attempt_count=1
 and r.claim_token is not null and r.cancelled_at is null and r.execution_mode='execute'
 and r.command_type in ('google_calendar_event_create','google_calendar_event_update','google_calendar_event_delete',
 'google_task_create','google_task_complete','google_task_update','google_task_delete')
 and a.decision='approved' and a.expires_at>now() and a.decided_at<=now() and a.required_aal='aal2'
 and a.payload_hash=encode(sha256(convert_to(r.typed_parameters::text,'UTF8')),'hex')
 and x.status='running' and x.approval_state='approved' and x.proposed_payload=r.typed_parameters
$$;
revoke all on function public.planner_approval_expiry(uuid,uuid) from public,anon,authenticated;
grant execute on function public.planner_approval_expiry(uuid,uuid) to service_role;
