-- Restrict approval and quarantine metadata to an owner-bound queued worker execution.
create function public.worker_manifest_authority(p_user uuid,p_request uuid,p_device uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',r.id,'approval_id',r.approval_id,'command_type',r.command_type,
    'channel',r.channel,'required_capability',r.required_capability,'authority',r.authority,
    'status',r.status,'mechanism',r.mechanism,'typed_parameters',r.typed_parameters,
    'approvals',jsonb_build_object('decided_at',a.decided_at,'decision',a.decision,
      'required_aal',a.required_aal,'expires_at',a.expires_at),
    'actions',jsonb_build_object('status',x.status,'approval_state',x.approval_state,'proposed_payload',x.proposed_payload),
    'retained',(select jsonb_build_object('purge_after',q.purge_after,'sha256',q.sha256,'restored_at',q.restored_at,
      'purged_at',q.purged_at,'worker_action_manifests',jsonb_build_object('execution_result',m.execution_result,
        'payload',jsonb_build_object('action',m.payload->>'action','approval_id',m.payload->>'approval_id',
         'precondition',m.payload->'precondition')))
      from public.quarantine_items q join public.worker_action_manifests m on q.manifest_id=m.id and q.device_id=m.device_id
      where q.user_id=p_user and q.device_id=p_device and m.plan_id::text<>r.typed_parameters->>'planId'
      and q.manifest_id::text=r.typed_parameters#>>'{actions,0,quarantine_manifest_id}'
      and q.purge_after<=a.decided_at and q.purged_at is null and q.restored_at is null))
 from public.execution_requests r
 join public.approvals a on a.id=r.approval_id and a.action_id=r.action_id and a.user_id=r.user_id
 join public.actions x on x.id=r.action_id and x.user_id=r.user_id
 join public.worker_devices d on d.id=p_device and d.user_id=r.user_id and d.revoked_at is null
 where r.id=p_request and r.user_id=p_user and r.command_type='local_worker_manifest_mutation'
   and r.status='queued' and r.cancelled_at is null and r.typed_parameters->>'deviceId'=p_device::text
   and a.decision='approved' and a.expires_at>now() and a.decided_at<=now()
   and a.payload_hash=encode(sha256(convert_to(r.typed_parameters::text,'UTF8')),'hex')
$$;
revoke all on function public.worker_manifest_authority(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.worker_manifest_authority(uuid,uuid,uuid) to service_role;

create or replace function public.record_worker_file_receipt(p_device uuid,p_manifest uuid,p_outcome text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 m public.worker_action_manifests;
 owner_id uuid;
 operation text;
 original_token text;
 target_token text;
 digest text;
 result jsonb;
begin
 select user_id into owner_id from public.worker_devices where id=p_device and revoked_at is null for update;
 if not found or p_outcome is null or p_outcome not in ('approved_move','approved_rename','approved_restore','approved_quarantine','approved_purge_quarantine','partial','denied') then
   raise exception 'worker_receipt_invalid';
 end if;
 select * into m from public.worker_action_manifests where id=p_manifest and device_id=p_device for update;
 if not found then raise exception 'worker_receipt_invalid'; end if;
 if p_outcome not in ('partial','denied') then
   if p_outcome is distinct from ('approved_' || (m.payload->>'action')) then raise exception 'worker_receipt_invalid'; end if;
   p_outcome:='verified';
 end if;
 if m.consumed_at is not null then
   if m.execution_result->>'outcome' is distinct from p_outcome then raise exception 'worker_receipt_conflict'; end if;
   return m.execution_result;
 end if;
 perform 1 from public.digital_plans where id=m.plan_id and user_id=owner_id and device_id=p_device
   and status in ('approved','executing','expired') for update;
 if not found or m.payload->>'manifest_id' is distinct from p_manifest::text
    or m.payload->>'device_id' is distinct from p_device::text
    or m.payload->>'plan_id' is distinct from m.plan_id::text
    or m.payload->>'version' is distinct from '1' then raise exception 'worker_receipt_invalid'; end if;
 operation:=m.payload->>'action';
 digest:=m.payload#>>'{precondition,sha256}';
 original_token:=encode(sha256(convert_to(m.payload->>'source','UTF8')),'hex');
 target_token:=encode(sha256(convert_to(m.payload->>'destination','UTF8')),'hex');
 if operation is null or operation not in ('move','rename','restore','quarantine','purge_quarantine')
   or digest is null or digest !~ '^[a-f0-9]{64}$' or (operation<>'purge_quarantine' and (original_token is null or target_token is null))
   or (operation='purge_quarantine' and (m.payload ?| array['source','destination'] or m.payload->>'quarantine_manifest_id' is null)) then
   raise exception 'worker_receipt_invalid';
 end if;
 -- Late reports reconcile a previously issued operation. They never renew its execution window.
 if p_outcome='verified' and operation='quarantine' then
   insert into public.quarantine_items(user_id,device_id,manifest_id,original_path_token,quarantine_path_token,sha256)
    values(owner_id,p_device,p_manifest,original_token,target_token,digest);
 elsif p_outcome='verified' and operation='purge_quarantine' then
   update public.quarantine_items q set purged_at=now()
   from public.worker_action_manifests prior
   where q.manifest_id=prior.id and q.user_id=owner_id and q.device_id=p_device
    and prior.device_id=p_device and prior.plan_id<>m.plan_id
    and prior.payload->>'approval_id'<>m.payload->>'approval_id'
    and prior.payload->>'action'='quarantine' and prior.execution_result->>'inventoryVerified'='true'
    and prior.payload->'precondition'=m.payload->'precondition'
    and q.manifest_id::text=m.payload->>'quarantine_manifest_id' and q.sha256=digest
    and q.purge_after<=m.created_at and q.restored_at is null and q.purged_at is null;
   if not found then raise exception 'worker_purge_mismatch'; end if;
 elsif p_outcome='verified' and operation='restore' then
   update public.quarantine_items q set restored_at=now(),restored_by=p_manifest
     from public.worker_action_manifests prior
     where q.manifest_id=prior.id and q.user_id=owner_id and q.device_id=p_device
       and prior.payload->>'approval_id'<>m.payload->>'approval_id'
       and q.original_path_token=target_token and q.quarantine_path_token=original_token
       and q.sha256=digest and q.purged_at is null and q.restored_at is null;
   if not found then raise exception 'worker_restore_mismatch'; end if;
 end if;
 result:=jsonb_build_object('manifestId',m.id,'operation',operation,'outcome',p_outcome,
   'success',p_outcome='verified','inventoryVerified',p_outcome='verified',
   'reason',case when p_outcome='verified' then 'approved_'||operation else p_outcome end);
 update public.worker_action_manifests set consumed_at=now(),execution_result=result where id=m.id;
 update public.digital_plans set status=case
   when p_outcome<>'verified' then 'expired'
   when exists(select 1 from public.worker_action_manifests where plan_id=m.plan_id and consumed_at is null)
     then 'approved' else 'complete' end
   where id=m.plan_id and status in ('approved','executing');
 insert into public.audit_events(user_id,actor_type,action_type,target_type,target_id,result,redacted_after)
 values(owner_id,'system','worker_file_receipt','worker_action_manifest',m.id::text,
   case when p_outcome='verified' then 'success' else 'failure' end,result);
 return result;
end;
$$;
revoke all on function public.record_worker_file_receipt(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.record_worker_file_receipt(uuid,uuid,text) to service_role;
