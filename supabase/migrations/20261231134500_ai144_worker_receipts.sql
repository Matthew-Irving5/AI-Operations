alter table public.quarantine_items
  add column restored_at timestamptz,
  add column restored_by uuid references public.worker_action_manifests(id),
  add constraint quarantine_restore_pair check ((restored_at is null)=(restored_by is null)
    and not (purged_at is not null and restored_at is not null));
alter table public.quarantine_items drop constraint quarantine_items_device_id_quarantine_path_token_key;
create unique index quarantine_active_path on public.quarantine_items(device_id,quarantine_path_token)
  where restored_at is null and purged_at is null;

-- Device identity is verified by the worker Edge handler. Never accept path or digest overrides.
create function public.record_worker_file_receipt(p_device uuid,p_manifest uuid,p_outcome text)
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
 if not found or p_outcome is null or p_outcome not in ('approved_move','approved_rename','approved_restore','approved_quarantine','partial','denied') then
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
 if operation is null or operation not in ('move','rename','restore','quarantine')
   or digest is null or digest !~ '^[a-f0-9]{64}$' or original_token is null or target_token is null then
   raise exception 'worker_receipt_invalid';
 end if;
 -- Late reports reconcile a previously issued operation. They never renew its execution window.
 if p_outcome='verified' and operation='quarantine' then
   insert into public.quarantine_items(user_id,device_id,manifest_id,original_path_token,quarantine_path_token,sha256)
    values(owner_id,p_device,p_manifest,original_token,target_token,digest);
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
