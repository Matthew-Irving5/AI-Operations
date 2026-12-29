begin;
select no_plan();
select set_config('qa.owner',(select id::text from public.app_users where is_allowed limit 1),true);
insert into public.workflow_runs(id,user_id,workflow_definition_id,status,trigger,idempotency_key)
select '29122026-0166-4000-8000-000000000001',current_setting('qa.owner')::uuid,id,'queued','test','qa166'
from public.workflow_definitions where code='systems-daily-cost-capacity';
insert into public.reports(id,user_id,run_id,title,summary,report_type,markdown,status)
values ('29122026-0166-4000-8000-000000000002',current_setting('qa.owner')::uuid,'29122026-0166-4000-8000-000000000001','QA','QA','systems-daily-cost-capacity','QA','completed');
insert into public.feedback(id,user_id,report_id,positive)
values ('29122026-0166-4000-8000-000000000003',current_setting('qa.owner')::uuid,'29122026-0166-4000-8000-000000000002',true);
insert into public.ai_calls(user_id,run_id,status,prompt_version_id)
select current_setting('qa.owner')::uuid,'29122026-0166-4000-8000-000000000001','submitted',id
from public.prompt_versions where evaluation_result->>'passed'='true' limit 1;
select ok(not has_function_privilege('anon','public.owned_feedback_evaluations(uuid[])','execute'),'Anonymous denied');
set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('qa.owner'),'role','authenticated','aal','aal2')::text,true);
select is((select passed from public.owned_feedback_evaluations(array['29122026-0166-4000-8000-000000000003']::uuid[])),true,'Owner sees linked boolean');
select is((select count(*) from public.owned_feedback_evaluations(array[gen_random_uuid()])),0::bigint,'No unrelated result');
select throws_ok('select * from public.owned_feedback_evaluations(array_fill(gen_random_uuid(),array[51]))','22023',null,'Bound enforced');
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('qa.owner'),'role','authenticated','aal','aal1')::text,true);
select throws_ok('select * from public.owned_feedback_evaluations(array[]::uuid[])','42501',null,'AAL1 denied');
reset role;
select * from finish();
rollback;
