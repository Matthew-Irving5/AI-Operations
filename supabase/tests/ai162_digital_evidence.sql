begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(9);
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
select pg_temp.record_item('approved_quarantine');
update public.digital_scans set status='complete',result_verified_at=now(),completed_at=now() where id=current_setting('ai144.scan')::uuid;
insert into public.digital_inventory_items(scan_id,user_id,path_token,filename,size_bytes,sha256)
 select current_setting('ai144.scan')::uuid,current_setting('ai144.owner')::uuid,n::text,'sensitive_name',50,case when n<=2 then repeat('c',64) end from generate_series(1,4) n;
insert into public.digital_findings(scan_id,user_id,category,severity,summary,evidence)
 select current_setting('ai144.scan')::uuid,current_setting('ai144.owner')::uuid,k,'low','sensitive_name',case when k='storage' then '[{"token":"private"}]'::jsonb else '[{}]'::jsonb end from unnest(array['storage','security']) k;
set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('ai144.owner'),'role','authenticated','aal','aal1')::text,true);
select throws_ok('select public.owned_digital_evidence()','42501',null,'AAL1 denied');
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('ai144.owner'),'role','authenticated','aal','aal2')::text,true);
select is(r->>'bytes','200','total storage') from jsonb_array_elements(public.owned_digital_evidence()->'results') r where r->>'id'=current_setting('ai144.scan');
select is(r->>'duplicates','1','ignore missing hashes and retain one copy') from jsonb_array_elements(public.owned_digital_evidence()->'results') r where r->>'id'=current_setting('ai144.scan');
select is(r->'findings','["storage / low"]'::jsonb,'ignore unsupported posture') from jsonb_array_elements(public.owned_digital_evidence()->'results') r where r->>'id'=current_setting('ai144.scan');
select is(a->>'state','quarantined','verified quarantine') from jsonb_array_elements(public.owned_digital_evidence()->'actions') a where a->>'task'=current_setting('ai144.item');
select unalike(public.owned_digital_evidence()::text,'%sensitive_name%','no path or summary');
reset role;
select pg_temp.record_item('approved_restore',pg_temp.issue('restore','hold','original'));
update public.digital_scans set result_verified_at=null where id=current_setting('ai144.scan')::uuid;
set local role authenticated;
select is(a->>'state','restored','restore linked to original receipt') from jsonb_array_elements(public.owned_digital_evidence()->'actions') a where a->>'task'=current_setting('ai144.item');
select ok(not exists(select from jsonb_array_elements(public.owned_digital_evidence()->'results') r where r->>'id'=current_setting('ai144.scan')),'unverified inventory suppressed');
select set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'role','authenticated','aal','aal2')::text,true);
select throws_ok('select public.owned_digital_evidence()','42501',null,'unknown owner denied');
select * from finish();
rollback;
