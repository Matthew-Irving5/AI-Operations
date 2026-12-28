begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
select set_config('ai141.owner',(select id::text from public.app_users where is_allowed limit 1),true);
select set_config('ai141.device',gen_random_uuid()::text,true);
select set_config('ai141.scan',gen_random_uuid()::text,true);
insert into public.worker_devices(id,user_id,label,public_key_b64,paired_at,state)
values(current_setting('ai141.device')::uuid,current_setting('ai141.owner')::uuid,'Synthetic','ai141-test-key',now(),'online');
insert into public.digital_scans(id,user_id,device_id,scan_kind,approved_roots)
values(current_setting('ai141.scan')::uuid,current_setting('ai141.owner')::uuid,current_setting('ai141.device')::uuid,'lightweight','[]');
select set_config('ai141.inventory',jsonb_build_array(jsonb_build_object(
  'pathToken',repeat('a',64),'filename','unusual.exe','sizeBytes',12,'sha256',repeat('b',64)))::text,true);
create function pg_temp.submit(items jsonb default current_setting('ai141.inventory')::jsonb,
  device uuid default current_setting('ai141.device')::uuid, owner_id uuid default current_setting('ai141.owner')::uuid)
returns jsonb language sql as $$
  select public.commit_worker_inventory(device,owner_id,current_setting('ai141.scan')::uuid,items,'synthetic-request')
$$;
set local role authenticated;
select throws_ok('select pg_temp.submit()','42501',null,'browser cannot commit results');
reset role;
set local role service_role;
select throws_ok('select pg_temp.submit(device=>gen_random_uuid())','42501','worker_unavailable','unknown device');
select throws_ok('select pg_temp.submit(owner_id=>gen_random_uuid())','42501','worker_unavailable','wrong owner');
select throws_ok($$select pg_temp.submit(current_setting('ai141.inventory')::jsonb || current_setting('ai141.inventory')::jsonb)$$,
  '23505',null,'duplicate path rolls back inventory');
reset role;
select is((select count(*) from public.digital_inventory_items where scan_id=current_setting('ai141.scan')::uuid),0::bigint,'no partial rows');
create function pg_temp.block_audit() returns trigger language plpgsql as $$
begin raise exception 'synthetic_audit_failure'; end $$;
create trigger block_scan_audit before insert on public.audit_events for each row execute function pg_temp.block_audit();
select throws_ok('select pg_temp.submit()','P0001','synthetic_audit_failure','audit failure aborts completion');
drop trigger block_scan_audit on public.audit_events;
select ok((select status='queued' and inventory_sha256 is null from public.digital_scans where id=current_setting('ai141.scan')::uuid),'failure leaves scan retryable');
set local role service_role;
select is(pg_temp.submit()->>'accepted','1','one signed item accepted');
select is(pg_temp.submit()->>'replayed','true','identical replay');
select throws_ok($$select pg_temp.submit('[]')$$,'23505','scan_result_conflict','contradictory replay denied');
reset role;
select ok((select status='complete' and result_verified_at=completed_at and completed_at is not null
  and inventory_sha256=encode(sha256(convert_to(current_setting('ai141.inventory'),'UTF8')),'hex')
  from public.digital_scans where id=current_setting('ai141.scan')::uuid),'digest and verification time bound to scan');
select is((select count(*) from public.audit_events where target_id=current_setting('ai141.scan')
  and action_type='worker_scan_result_verified'),1::bigint,'one result audit');
select is((select classification from public.digital_inventory_items where scan_id=current_setting('ai141.scan')::uuid),
  'unclassified','unusual filename alone is not a risk verdict');
update public.worker_devices set revoked_at=now(),state='revoked' where id=current_setting('ai141.device')::uuid;
select throws_ok('select pg_temp.submit()','42501','worker_unavailable','device revocation prevents replay');
select * from finish();
rollback;
