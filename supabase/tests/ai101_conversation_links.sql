begin;
select no_plan();
select set_config('ai101.owner',(select id::text from public.app_users where is_allowed limit 1),true);
select set_config('ai101.chat',(select conversation_id::text from public.create_owned_conversation(
  current_setting('ai101.owner')::uuid,'web_chat','finance','Synthetic',gen_random_uuid())),true);
select set_config('ai101.other',(select conversation_id::text from public.create_owned_conversation(
  current_setting('ai101.owner')::uuid,'web_chat','personal','Other',gen_random_uuid())),true);

insert into public.conversation_messages(id,conversation_id,user_id,direction,sender_kind,channel,
  semantic_type,authority,body_text,body_sha256,deduplication_key)
values('00000000-0000-4000-8000-000000001010',current_setting('ai101.chat')::uuid,
  current_setting('ai101.owner')::uuid,'inbound','user','web_chat','statement','verified_user',
  'sample',encode(sha256(convert_to('sample','UTF8')),'hex'),'ai101-sample');
insert into public.workflow_runs(id,user_id,workflow_definition_id,trigger,idempotency_key)
select '00000000-0000-4000-8000-000000001011',current_setting('ai101.owner')::uuid,id,'test','ai101-run'
from public.workflow_definitions where code='systems-daily-cost-capacity';
insert into public.reports(id,user_id,report_type,title,summary,markdown)
values ('00000000-0000-4000-8000-000000001012',current_setting('ai101.owner')::uuid,'synthetic','Example','Test','Test');
insert into public.actions(id,user_id,action_type,title,description,risk_class)
values ('00000000-0000-4000-8000-000000001013',current_setting('ai101.owner')::uuid,'synthetic','Example','Test','low');
insert into public.evidence_references(id,user_id,source_type,source_url,title,retrieved_at,verification_method,confidence)
values ('00000000-0000-4000-8000-000000001014',current_setting('ai101.owner')::uuid,
  'external_url','https://example.test/fixture','Synthetic',now(),'authoritative_url','high');
create function pg_temp.attach(kind text,target uuid,msg uuid default null,
  chat uuid default current_setting('ai101.chat')::uuid,owner_id uuid default current_setting('ai101.owner')::uuid)
returns void language sql as $$
  insert into public.conversation_entity_links(conversation_id,user_id,message_id,entity_type,entity_id,relation)
    values(chat,owner_id,msg,kind,target,'context')
$$;
set local role service_role;
select lives_ok($$select pg_temp.attach('workflow_run','00000000-0000-4000-8000-000000001011')$$,'run link');
select lives_ok($$select pg_temp.attach('report','00000000-0000-4000-8000-000000001012')$$,'report link');
select lives_ok($$select pg_temp.attach('action','00000000-0000-4000-8000-000000001013')$$,'action link');
select lives_ok($$select pg_temp.attach('evidence_reference','00000000-0000-4000-8000-000000001014',
  '00000000-0000-4000-8000-000000001010')$$,'message evidence link');
select throws_ok($$select pg_temp.attach('report','00000000-0000-4000-8000-000000001012')$$,'23505',null,'null-message duplicate');
select throws_ok($$select pg_temp.attach('action',gen_random_uuid())$$,'23503','conversation_target_not_owned','orphan denied');
select throws_ok($$select pg_temp.attach('report','00000000-0000-4000-8000-000000001012',owner_id=>gen_random_uuid())$$,
  '23503','conversation_target_not_owned','wrong owner denied');
select throws_ok($$select pg_temp.attach('action','00000000-0000-4000-8000-000000001013',
  '00000000-0000-4000-8000-000000001010',current_setting('ai101.other')::uuid)$$,
  '23503','conversation_message_not_owned','same owner different conversation denied');
select is((select count(*) from public.conversation_entity_links where conversation_id=current_setting('ai101.chat')::uuid),
  4::bigint,'rejections leave no extra rows');
reset role;
select * from finish();
rollback;
