-- Separate one-time owner proof for archive downloads.
alter table public.mfa_action_gates
  drop constraint if exists mfa_action_gates_action_key_check;

alter table public.mfa_action_gates
  add constraint mfa_action_gates_action_key_check
  check (action_key in (
    'apple_bridge_create', 'apple_bridge_revoke', 'gmail_test_notification',
    'connection_revoke', 'connection_scope_change',
    'worker_device_register', 'worker_device_revoke', 'digital_scan_create',
    'finance_configure', 'finance_import', 'github_sync', 'schedule_update', 'archive_download'
  ));

create or replace function public.create_mfa_action_gate(p_action_key text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_gate_id uuid;
begin
  if v_user_id is null or not public.is_allowed_aal2() then
    raise exception 'fresh_mfa_required';
  end if;
  if p_action_key not in (
    'apple_bridge_create', 'apple_bridge_revoke', 'gmail_test_notification',
    'connection_revoke', 'connection_scope_change',
    'worker_device_register', 'worker_device_revoke', 'digital_scan_create',
    'finance_configure', 'finance_import', 'github_sync', 'schedule_update', 'archive_download'
  ) then
    raise exception 'invalid_mfa_action';
  end if;
  if not exists (
    select 1 from public.mfa_reauthentication_events
    where user_id = v_user_id and verified_at >= now() - interval '1 minute'
  ) then
    raise exception 'fresh_mfa_required';
  end if;
  if p_action_key='archive_download' then
    -- A browser can request a reauthentication event, but only the issuer signs the TOTP timestamp.
    if not exists (
      select 1 from jsonb_array_elements(auth.jwt()->'amr') proof
      where proof->>'method'='totp' and (proof->>'timestamp')::bigint
        between floor(extract(epoch from now()))-60 and floor(extract(epoch from now()))
    ) then raise exception 'fresh_mfa_required'; end if;
    perform 1 from public.app_users where id=v_user_id for update;
    if exists (
      select 1 from public.mfa_action_gates g
      where g.user_id=v_user_id and g.action_key='archive_download' and
        g.created_at >= (select max(to_timestamp((proof->>'timestamp')::bigint))
          from jsonb_array_elements(auth.jwt()->'amr') proof where proof->>'method'='totp')
    ) then raise exception 'fresh_mfa_required'; end if;
  end if;
  insert into public.mfa_action_gates(user_id, action_key)
  values (v_user_id, p_action_key)
  returning id into v_gate_id;
  return v_gate_id;
end;
$$;

create function public.authorize_archive_download(p_key text,p_gate uuid,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  owner_id uuid:=auth.uid();
  item public.source_objects;
begin
  if owner_id is null or public.is_allowed_aal2() is not true then return null; end if;
  if public.consume_mfa_action_gate(p_gate,'archive_download') is true and length(p_key)<=1024 then
    select * into item from public.source_objects
      where user_id=owner_id and r2_key=p_key and size_bytes between 1 and 1000000
        and ((source='finance_upload' and mime_type='text/csv')
          or (source='apple_health' and mime_type='application/json'));
  end if;
  insert into public.audit_events(user_id,actor_type,action_type,target_type,target_id,aal,correlation_id,result)
    values(owner_id,'user','archive_download_authorization','source_object',item.id::text,'aal2',p_request,
      case when item.id is null then 'denied' else 'granted' end);
  if item.id is null then return null; end if;
  return jsonb_build_object('userId',item.user_id,'sha256',item.sha256,'bytes',item.size_bytes,'mimeType',item.mime_type);
end;
$$;
revoke all on function public.authorize_archive_download(text,uuid,uuid) from public,anon,service_role;
grant execute on function public.authorize_archive_download(text,uuid,uuid) to authenticated;
