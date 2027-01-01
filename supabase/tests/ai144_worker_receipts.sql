begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
select set_config('ai144.owner',(select id::text from public.app_users where is_allowed limit 1),true);
select set_config('ai144.device',gen_random_uuid()::text,true);
select set_config('ai144.scan',gen_random_uuid()::text,true);
insert into public.worker_devices(id,user_id,label,public_key_b64,paired_at,state)
values(current_setting('ai144.device')::uuid,current_setting('ai144.owner')::uuid,'Synthetic','ai144-test-key',now(),'online');
insert into public.digital_scans(id,user_id,device_id,scan_kind,approved_roots)
values(current_setting('ai144.scan')::uuid,current_setting('ai144.owner')::uuid,current_setting('ai144.device')::uuid,'lightweight','[]');
create function pg_temp.issue(operation text, original text, target text) returns uuid
language plpgsql as $$
declare plan uuid:=gen_random_uuid(); mid uuid:=gen_random_uuid(); device uuid:=current_setting('ai144.device')::uuid;
begin
 insert into public.digital_plans(id,user_id,scan_id,device_id,payload,payload_sha256,status,approved_at)
 values(plan,current_setting('ai144.owner')::uuid,current_setting('ai144.scan')::uuid,device,
  '[]',encode(sha256(convert_to(plan::text,'UTF8')),'hex'),'approved',now());
 insert into public.worker_action_manifests(id,plan_id,device_id,payload,payload_sha256,signature_b64,expires_at)
 values(mid,plan,device,jsonb_build_object('version',1,'manifest_id',mid,'device_id',device,'plan_id',plan,
 'approval_id',gen_random_uuid(),'action',operation,'source',original,'destination',target,
 'precondition',jsonb_build_object('sha256',repeat('b',64))),encode(sha256(convert_to(mid::text,'UTF8')),'hex'),'synthetic',now()+interval '1 minute');
 return mid;
end $$;
select set_config('ai144.item',pg_temp.issue('quarantine','original','hold')::text,true);
create function pg_temp.record_item(outcome text, mid uuid default current_setting('ai144.item')::uuid)
 returns jsonb language sql as $$
 select public.record_worker_file_receipt(current_setting('ai144.device')::uuid,mid,outcome)
$$;
set local role authenticated;
select throws_ok($$select pg_temp.record_item('approved_quarantine')$$,'42501',null,'Browser cannot forge receipts');
set local role service_role;
select throws_ok($$select public.record_worker_file_receipt(gen_random_uuid(),current_setting('ai144.item')::uuid,'approved_quarantine')$$,'P0001','worker_receipt_invalid','Wrong device');
select throws_ok($$select pg_temp.record_item('verified')$$,'P0001','worker_receipt_invalid','Unverified legacy claim rejected');
select throws_ok($$select pg_temp.record_item('approved_move')$$,'P0001','worker_receipt_invalid','Wrong operation rejected');
select is(pg_temp.record_item('approved_quarantine'),pg_temp.record_item('approved_quarantine'),'Repeat returns the same result');
select throws_ok($$select pg_temp.record_item('denied')$$,'P0001','worker_receipt_conflict','Cannot change a result');
reset role;
select is((select count(*) from public.quarantine_items where manifest_id=current_setting('ai144.item')::uuid
 and restored_at is null and purge_after>=quarantined_at+interval '30 days'
 and original_path_token<>'original' and quarantine_path_token<>'hold'),1::bigint,'One retained item without raw paths');
select is(pg_temp.record_item('partial',pg_temp.issue('restore','hold','original'))->>'success','false','Partial is not success');
select throws_ok($$select pg_temp.record_item('approved_restore',pg_temp.issue('restore','hold','other'))$$,'P0001','worker_restore_mismatch','Wrong destination refused');
select is(pg_temp.record_item('approved_restore',pg_temp.issue('restore','hold','original'))->>'inventoryVerified','true','Verified restoration');
select ok((select restored_at is not null and restored_by is not null and purged_at is null from public.quarantine_items
 where manifest_id=current_setting('ai144.item')::uuid),'Receipt retained after restore');
select set_config('ai145.item',pg_temp.issue('quarantine','new','retained')::text,true);
select is(pg_temp.record_item('approved_quarantine',current_setting('ai145.item')::uuid)->>'success','true','Second object quarantined');
create function pg_temp.issue_purge() returns uuid language plpgsql as $$
declare mid uuid:=pg_temp.issue('purge_quarantine','unused','unused');
begin
 update public.worker_action_manifests set payload=(payload-'source'-'destination')||
  jsonb_build_object('quarantine_manifest_id',current_setting('ai145.item')) where id=mid;
 return mid;
end $$;
select throws_ok($$select pg_temp.record_item('approved_purge_quarantine',pg_temp.issue_purge())$$,
 'P0001','worker_purge_mismatch','Early purge rejected');
update public.quarantine_items set quarantined_at=now()-interval '31 days',purge_after=now()-interval '1 day'
 where manifest_id=current_setting('ai145.item')::uuid;
select is(pg_temp.record_item('partial',pg_temp.issue_purge())->>'success','false','Unconfirmed rescan not successful');
select ok((select purged_at is null from public.quarantine_items where manifest_id=current_setting('ai145.item')::uuid),'Partial does not mark absent');
select set_config('ai145.purge',pg_temp.issue_purge()::text,true);
set local role service_role;
select is(public.worker_manifest_authority(current_setting('ai144.owner')::uuid,gen_random_uuid(),current_setting('ai144.device')::uuid),null::jsonb,'Unknown authority denied');
select is(pg_temp.record_item('approved_purge_quarantine',current_setting('ai145.purge')::uuid)->>'inventoryVerified','true','Confirmed absence persisted');
select is(pg_temp.record_item('approved_purge_quarantine',current_setting('ai145.purge')::uuid)->>'success','true','Replay stable');
reset role;
select is((select count(*) from public.audit_events where target_id=current_setting('ai145.purge') and action_type='worker_file_receipt'),1::bigint,'One permanent receipt audit');
select ok((select purged_at is not null and restored_at is null from public.quarantine_items where manifest_id=current_setting('ai145.item')::uuid),'Retained quarantine tombstone');
select throws_ok($$select pg_temp.record_item('approved_purge_quarantine',pg_temp.issue_purge())$$,
 'P0001','worker_purge_mismatch','Cannot purge the same origin twice');
select * from finish();
rollback;
