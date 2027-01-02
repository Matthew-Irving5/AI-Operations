begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
insert into public.conversations(id,user_id,originating_channel,originating_manager_code,current_manager_code,subject,gmail_thread_id)
values ('00000000-0000-4000-8000-000000001001','00000000-0000-0000-0000-000000000101','web_chat','personal','personal','Contract test',null);
insert into public.conversation_participants(conversation_id,user_id,kind,role)
values ('00000000-0000-4000-8000-000000001001','00000000-0000-0000-0000-000000000101','user','owner');
insert into public.conversation_messages(id,conversation_id,user_id,direction,sender_kind,channel,semantic_type,authority,body_text,body_sha256,deduplication_key,created_at)
values ('00000000-0000-4000-8000-000000001002','00000000-0000-4000-8000-000000001001','00000000-0000-0000-0000-000000000101','inbound','user','web_chat','request','verified_user','test',repeat('a',64),'test-message-1',now());

insert into public.conversation_messages(id,conversation_id,user_id,direction,sender_kind,channel,semantic_type,authority,
 body_text,body_sha256,deduplication_key,gmail_message_id,gmail_thread_id)
 select '00000000-0000-4000-8000-000000001009',conversation_id,user_id,'inbound','user','gmail','request','verified_user',
 'fixture',repeat('b',64),'mail-test','mail-1','thread-1' from public.conversation_messages where id='00000000-0000-4000-8000-000000001002';
create function pg_temp.ingest(k text default null,mail boolean default false,
 owner_id uuid default '00000000-0000-0000-0000-000000000101',name text default 'one.txt',bytes integer default 7)
 returns jsonb language sql as $$
 select public.ingest_private_attachment(owner_id,case when mail then '00000000-0000-4000-8000-000000001009'::uuid
 else '00000000-0000-4000-8000-000000001002'::uuid end,name,'text/plain',bytes,repeat('a',64),'local',k)
$$;
set local role authenticated;
select throws_ok('select pg_temp.ingest()','42501',null,'Browser cannot reserve');
reset role;
set local role service_role;
select throws_ok('select pg_temp.ingest(owner_id=>gen_random_uuid())','P0001','attachment_input_invalid','Wrong owner refused');
select throws_ok($$select pg_temp.ingest(name=>'other.png')$$,'P0001','attachment_input_invalid','Wrong extension');
select throws_ok('select pg_temp.ingest(bytes=>10485761)','P0001','attachment_input_invalid','Oversize');
reset role;
select is((select count(*) from attachment_private.reservations),0::bigint,'No reservation on denial');
set local role service_role;
select is(pg_temp.ingest(),pg_temp.ingest(mail=>true),'Same bytes reuse canonical identity');
select throws_ok($$select pg_temp.ingest('forged-key')$$,'P0001','attachment_identity_conflict','Reject unverified key');
reset role;
select set_config('qa.key','local/'||user_id||'/conversations/'||to_char(captured_at at time zone 'UTC','YYYY/MM/DD')||
 '/attachment/aa/'||id||'-attachment-'||sha256,true) from attachment_private.reservations where sha256=repeat('a',64);
set local role service_role;
select is(pg_temp.ingest(current_setting('qa.key')),pg_temp.ingest(current_setting('qa.key')),'Retry returns same receipt');
select is(pg_temp.ingest(current_setting('qa.key'),true,name=>'other.txt')->>'channel','gmail','Channel from stored message');
select throws_ok($$select pg_temp.ingest(current_setting('qa.key'),name=>'changed.txt')$$,'P0001','attachment_link_conflict','Replay cannot change name');
reset role;
select is((select count(*) from public.source_objects where r2_key=current_setting('qa.key')),1::bigint,'One private object');
select is((select count(*) from public.conversation_attachments where retention_state='quarantined' and malware_scan_status='pending'
 and data_classification='restricted' and original_filename in ('one.txt','other.txt')),2::bigint,'Two restricted quarantine links');
select is((select count(*) from public.audit_events where action_type='attachment_ingest'),2::bigint,'Once per link');
select * from finish();
rollback;
