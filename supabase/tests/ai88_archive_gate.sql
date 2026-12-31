begin;
select no_plan();
select set_config('qa.owner',(select id::text from public.app_users where is_allowed limit 1),true);
insert into public.source_objects(user_id,r2_key,sha256,size_bytes,mime_type,data_classification,source,captured_at)
values(current_setting('qa.owner')::uuid,'qa88-private',repeat('a',64),5,'text/csv','highly_sensitive','finance_upload',now());
insert into public.mfa_reauthentication_events(user_id,method) values(current_setting('qa.owner')::uuid,'totp');
insert into public.mfa_action_gates(id,user_id,action_key,created_at,expires_at)
values('29122026-0088-4000-8000-000000000001',current_setting('qa.owner')::uuid,'archive_download',now()-interval '5 minutes',now()-interval '3 minutes');
set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('qa.owner'),'role','authenticated','aal','aal2')::text,true);
select throws_ok($$select public.create_mfa_action_gate('archive_download')$$,'fresh_mfa_required','Unsigned proof denied');
select is(public.authorize_archive_download('qa88-private','29122026-0088-4000-8000-000000000001',gen_random_uuid()),null,'Expired gate denied');
select is(public.authorize_archive_download('qa88-private',public.create_mfa_action_gate('schedule_update'),gen_random_uuid()),null,'Wrong action denied');
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('qa.owner'),'role','authenticated','aal','aal2',
  'amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now())))))::text,true);
select set_config('qa.gate',public.create_mfa_action_gate('archive_download')::text,true);
select throws_ok($$select public.create_mfa_action_gate('archive_download')$$,'fresh_mfa_required','Single gate per verification');
select is(public.authorize_archive_download('qa88-private',current_setting('qa.gate')::uuid,gen_random_uuid())->>'bytes','5','Owner gets verified metadata');
select is(public.authorize_archive_download('qa88-private',current_setting('qa.gate')::uuid,gen_random_uuid()),null,'Replay denied');
reset role;
select ok(exists(select 1 from public.audit_events where action_type='archive_download_authorization' and result='granted'),'Grant audited');
select ok(exists(select 1 from public.audit_events where action_type='archive_download_authorization' and result='denied'),'Denial audited');
select ok(not exists(select 1 from public.audit_events e where action_type='archive_download_authorization' and row_to_json(e)::text like '%qa88-private%'),'No archive key in audit');
select * from finish();
rollback;
