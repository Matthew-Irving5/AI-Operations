-- Only the authenticated worker adapter calls this after checking the signature.
create function public.commit_worker_inventory(
  p_device_id uuid, p_user_id uuid, p_scan_id uuid, p_inventory jsonb, p_request_id text
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  scan public.digital_scans%rowtype;
  verified timestamptz;
  digest text;
  run_correlation uuid;
begin
  perform 1 from public.worker_devices where id=p_device_id and user_id=p_user_id
    and paired_at is not null and revoked_at is null and state <> 'revoked' for share;
  if not found then raise exception using errcode='42501',message='worker_unavailable'; end if;
  select * into scan from public.digital_scans
    where id=p_scan_id and user_id=p_user_id and device_id=p_device_id
    and status in ('queued','waiting_for_device','running','complete') for update;
  if not found then raise exception using errcode='P0002',message='scan_unavailable'; end if;
  if jsonb_typeof(p_inventory) is distinct from 'array' or jsonb_array_length(p_inventory)>10000 then
    raise exception using errcode='22023',message='invalid_inventory';
  end if;
  digest := encode(sha256(convert_to(p_inventory::text,'UTF8')),'hex');
  if scan.status='complete' then
    if scan.inventory_sha256 is not null and scan.inventory_sha256 <> digest then
      raise exception using errcode='23505',message='scan_result_conflict';
    end if;
    return jsonb_build_object('accepted',0,'verifiedAt',scan.result_verified_at,'replayed',true);
  end if;
  if scan.run_id is not null then
    select correlation_id into run_correlation from public.workflow_runs
      where id=scan.run_id and user_id=p_user_id;
    if not found then raise exception using errcode='42501',message='run_not_owned'; end if;
  end if;
  if exists(select 1 from public.digital_inventory_items where scan_id=p_scan_id) then
    raise exception using errcode='23505',message='partial_inventory_conflict';
  end if;
  insert into public.digital_inventory_items(scan_id,user_id,path_token,filename,size_bytes,sha256,modified_at)
    select p_scan_id,p_user_id,r."pathToken",r.filename,r."sizeBytes",r.sha256,r."modifiedAt"
    from jsonb_to_recordset(p_inventory) as r("pathToken" text,filename text,"sizeBytes" bigint,sha256 text,"modifiedAt" timestamptz);
  verified := clock_timestamp();
  update public.digital_scans set status='complete',progress=100,completed_at=verified,
    result_verified_at=verified,inventory_sha256=digest where id=p_scan_id;
  insert into public.audit_events(user_id,actor_type,action_type,target_type,target_id,aal,result,correlation_id,redacted_after)
    values(p_user_id,'worker','worker_scan_result_verified','digital_scan',p_scan_id::text,'worker_key','success',
      run_correlation,jsonb_build_object('inventoryCount',jsonb_array_length(p_inventory),'requestId',left(p_request_id,128)));
  if scan.run_id is not null then perform public.complete_deterministic_workflow_run(scan.run_id); end if;
  return jsonb_build_object('accepted',jsonb_array_length(p_inventory),'verifiedAt',verified,'replayed',false);
end;
$$;
revoke all on function public.commit_worker_inventory(uuid,uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.commit_worker_inventory(uuid,uuid,uuid,jsonb,text) to service_role;
