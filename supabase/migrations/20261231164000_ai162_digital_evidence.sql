create or replace function public.owned_digital_evidence() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare owner_id uuid := auth.uid();
begin
 if owner_id is null or public.is_allowed_aal2() is not true then
   raise insufficient_privilege using message='digital_evidence_mfa_required';
 end if;
 return (
 with recent as (
   select s.id,s.run_id from public.digital_scans s
   join public.worker_devices d on d.id=s.device_id and d.user_id=owner_id
   where s.user_id=owner_id and s.status='complete' and s.result_verified_at is not null
   and s.completed_at >= now()-interval '30 days'
   order by s.completed_at desc limit 25
 ), inventory as (
   select i.scan_id,i.size_bytes,i.sha256,count(*) as copies
   from public.digital_inventory_items i join recent r on r.id=i.scan_id
   where i.user_id=owner_id group by i.scan_id,i.size_bytes,i.sha256
 ), results as (
   select r.id,r.run_id,
    (select sum(size_bytes*copies) from inventory where scan_id=r.id) as bytes,
    (select sum(copies-1) from inventory where scan_id=r.id and sha256 ~ '^[a-f0-9]{64}$') as duplicates,
    array(select distinct f.category||' / '||f.severity::text from public.digital_findings f
      where f.user_id=owner_id and f.scan_id=r.id and
      exists(select 1 from jsonb_array_elements(case when jsonb_typeof(f.evidence)='array' then f.evidence else '[]' end) e
        where jsonb_typeof(e)='object' and e <> '{}'::jsonb)) as findings
   from recent r
 ), actions as (
   select p.id,p.scan_id,m.id as task,m.consumed_at,m.payload->>'action' as operation,
    case when m.consumed_at is not null then
      case when m.execution_result->>'inventoryVerified'='true' and m.execution_result->>'outcome'='verified'
       then case when q.purged_at is not null then 'purged' when q.restored_at is not null then 'restored'
          when q.id is not null then 'quarantined' else 'verified' end
       else 'unverified' end
     when p.status in ('rejected','expired') or m.expires_at <= now() then
       case when p.status='rejected' then 'rejected' else 'expired' end
     when m.id is not null and p.status in ('executing','approved') then 'queued'
     else p.status end as state,q.restored_by,q.purge_after
   from public.digital_plans p join public.digital_scans s on s.id=p.scan_id and s.device_id=p.device_id and s.user_id=owner_id
   join public.worker_devices d on d.id=p.device_id and d.user_id=owner_id
   left join public.worker_action_manifests m on m.plan_id=p.id and m.device_id=p.device_id
   left join public.quarantine_items q on q.manifest_id=m.id and q.user_id=owner_id and q.device_id=p.device_id
   where p.user_id=owner_id order by coalesce(q.restored_at,m.consumed_at,m.created_at,p.created_at) desc limit 50
 )
 select jsonb_build_object('results',coalesce((select jsonb_agg(results) from results),'[]'),
 'actions',coalesce((select jsonb_agg(actions) from actions),'[]'))
 );
end $$;
revoke all on function public.owned_digital_evidence() from public,anon,service_role;
grant execute on function public.owned_digital_evidence() to authenticated;
