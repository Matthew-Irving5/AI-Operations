begin;
select no_plan();
select set_config('qa.owner',(select id::text from public.app_users where is_allowed limit 1),true);
insert into public.workflow_runs(id,user_id,workflow_definition_id,status,trigger,idempotency_key)
select '29122026-0147-4000-8000-000000000001',current_setting('qa.owner')::uuid,id,'queued','test','qa147'
from public.workflow_definitions where code='systems-daily-cost-capacity';
insert into public.reports(id,user_id,run_id,title,summary,report_type,markdown,status)
values ('29122026-0147-4000-8000-000000000002',current_setting('qa.owner')::uuid,'29122026-0147-4000-8000-000000000001','QA','QA','systems-daily-cost-capacity','QA','completed');
insert into public.report_sections(id,report_id,code,title,content,display_order)
values('29122026-0147-4000-8000-000000000003','29122026-0147-4000-8000-000000000002','qa','Summary','QA',1);
insert into public.evidence_references(id,user_id,source_type,source_url,title,verification_method,confidence)
values('29122026-0147-4000-8000-000000000004',current_setting('qa.owner')::uuid,'external_url','https://example.org/qa','QA','authoritative_url','high');
insert into public.evidence_links(user_id,entity_type,entity_id,evidence_reference_id,relation)
values(current_setting('qa.owner')::uuid,'report_section','29122026-0147-4000-8000-000000000003','29122026-0147-4000-8000-000000000004','supports');
insert into public.conversations(id,user_id,originating_channel,originating_manager_code,current_manager_code,subject)
values('29122026-0147-4000-8000-000000000005',current_setting('qa.owner')::uuid,'web_chat','finance','finance','QA');
insert into public.conversation_messages(id,conversation_id,user_id,direction,sender_kind,channel,semantic_type,authority,body_text,body_sha256,deduplication_key)
values('29122026-0147-4000-8000-000000000006','29122026-0147-4000-8000-000000000005',current_setting('qa.owner')::uuid,'inbound','user','web_chat','response','verified_user','QA',encode(sha256('QA'::bytea),'hex'),'qa147-message');
insert into public.conversation_entity_links(conversation_id,user_id,message_id,entity_type,entity_id,relation)
values('29122026-0147-4000-8000-000000000005',current_setting('qa.owner')::uuid,'29122026-0147-4000-8000-000000000006','evidence_reference','29122026-0147-4000-8000-000000000004','supports');
select ok(not has_table_privilege('authenticated','public.evidence_references','select'),'No raw evidence grant');
set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('qa.owner'),'role','authenticated','aal','aal2')::text,true);
select is((select x#>>'{sources,0,source_url}' from public.owned_report_sections(array['29122026-0147-4000-8000-000000000002']::uuid[]) x),'https://example.org/qa','Owner sees supporting evidence');
select is((select count(*) from public.owned_report_sections(array[gen_random_uuid()])),0::bigint,'Report scope');
select is((select x->>'title' from public.owned_conversation_sources('29122026-0147-4000-8000-000000000005',array['29122026-0147-4000-8000-000000000004']::uuid[]) x),'QA','Linked conversation evidence');
select is((select count(*) from public.owned_conversation_sources(gen_random_uuid(),array['29122026-0147-4000-8000-000000000004']::uuid[])),0::bigint,'Wrong thread denied');
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('qa.owner'),'role','authenticated','aal','aal1')::text,true);
select throws_ok('select * from public.owned_report_sections(array[]::uuid[])','42501',null,'AAL1 denied for sections');
select throws_ok('select * from public.owned_conversation_sources(gen_random_uuid(),array[]::uuid[])','42501',null,'AAL1 denied for messages');
reset role;
select * from finish();
rollback;
