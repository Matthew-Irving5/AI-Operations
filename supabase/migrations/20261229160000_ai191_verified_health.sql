-- Service-only transaction. Never grant direct writes to Health tables.
create or replace function public.commit_verified_health(p_owner uuid, p_raw text, p_receipt jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  payload jsonb;
  digest text;
  object_key text:=p_receipt->>'key';
  source_id uuid;
  manifest_id uuid;
  previous public.health_imports;
  captured timestamptz;
  sample_count integer;
begin
  if not exists(select 1 from public.app_users where id=p_owner and is_allowed) then
    raise exception 'Health owner unavailable' using errcode='42501';
  end if;
  if p_raw is null or octet_length(p_raw) not between 1 and 1000000 then
    raise exception 'Invalid Health archive size' using errcode='22023';
  end if;
  digest:=encode(sha256(convert_to(p_raw,'UTF8')),'hex');
  payload:=p_raw::jsonb;
  captured:=(payload->>'collectedTo')::timestamptz;
  if (p_receipt @> jsonb_build_object('ok',true,'userId',p_owner,'bytes',octet_length(p_raw),
        'sha256',digest,'mimeType','application/json')) is not true
      or (object_key ~ ('^(staging|prod)/'||p_owner||'/health/'||
        to_char(captured at time zone 'UTC','YYYY/MM/DD')||'/raw-health-export/'||
        left(digest,2)||'/'||left(digest,8)||'-'||substr(digest,9,4)||'-5'||substr(digest,14,3)||
        '-8'||substr(digest,18,3)||'-'||substr(digest,21,12)||'-export[.]json$')) is not true
      or (payload->>'idempotencyKey' ~ '^[a-zA-Z0-9:_-]{8,128}$') is not true
      or jsonb_typeof(payload->'samples') is distinct from 'array' then
    raise exception 'Unverified Health archive' using errcode='22023';
  end if;
  sample_count:=jsonb_array_length(payload->'samples');
  if sample_count>10000 then raise exception 'Health sample limit' using errcode='22023'; end if;

  -- Serialise concurrent retries for this owner, including the first insert.
  perform 1 from public.app_users where id=p_owner and is_allowed for update;
  if not found then raise exception 'Health owner unavailable' using errcode='42501'; end if;
  select * into previous from public.health_imports
    where user_id=p_owner and source='apple_health' and idempotency_key=payload->>'idempotencyKey';
  if found then
    if previous.payload_sha256<>digest or previous.status<>'processed' or not exists(
      select 1 from public.source_objects where id=previous.source_object_id and user_id=p_owner
        and r2_key=object_key and sha256=digest and size_bytes=octet_length(p_raw)
        and mime_type='application/json' and source='apple_health'
    ) then raise exception 'Health replay conflict' using errcode='23505'; end if;
    return jsonb_build_object('imported',false,'replay',true,'importId',previous.id);
  end if;
  insert into public.source_objects(user_id,r2_key,sha256,size_bytes,mime_type,data_classification,source,captured_at)
  values(p_owner,object_key,digest,octet_length(p_raw),'application/json','highly_sensitive','apple_health',now())
  returning id into source_id;
  insert into public.health_imports(user_id,source,idempotency_key,payload_sha256,source_object_id,
    device_name,collected_from,collected_to,status)
  values(p_owner,'apple_health',payload->>'idempotencyKey',digest,source_id,payload->>'deviceName',
    (payload->>'collectedFrom')::timestamptz,captured,'processed') returning id into manifest_id;
  insert into public.health_samples(user_id,import_id,source,external_id,metric,observed_at,value,unit,
    original_value,original_unit,device_name,revision,deleted_at)
  select p_owner,manifest_id,'apple_health',s->>'externalId',s->>'metric',(s->>'observedAt')::timestamptz,
    (s->>'value')::numeric,s->>'unit',(s->>'value')::numeric,s->>'unit',
    coalesce(s->>'deviceName',payload->>'deviceName'),coalesce((s->>'revision')::integer,1),(s->>'deletedAt')::timestamptz
  from jsonb_array_elements(payload->'samples') s
  on conflict(user_id,source,external_id,revision) do update set
    import_id=excluded.import_id,metric=excluded.metric,observed_at=excluded.observed_at,
    value=excluded.value,unit=excluded.unit,original_value=excluded.original_value,
    original_unit=excluded.original_unit,device_name=excluded.device_name,deleted_at=excluded.deleted_at;
  perform public.record_source_freshness(p_owner,'apple_health',captured,now(),interval '24 hours','fresh',null,
    jsonb_build_object('transport','health_ingest','import_id',manifest_id,'persisted_count',sample_count));
  return jsonb_build_object('imported',true,'importId',manifest_id,'samples',sample_count);
end;
$$;
revoke all on function public.commit_verified_health(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.commit_verified_health(uuid,text,jsonb) to service_role;
