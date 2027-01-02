begin;
select no_plan();
select set_config('qa.owner',(select id::text from public.app_users where is_allowed limit 1),true);
insert into public.workflow_runs(id,user_id,workflow_definition_id,status,trigger,idempotency_key)
select gen_random_uuid(),current_setting('qa.owner')::uuid,id,'queued','test','qa150'
from public.workflow_definitions where code='systems-daily-cost-capacity';
insert into public.attention_items(user_id,source_run_id,source_manager_code,item_type,finding,recommended_communication,
 deduplication_key,priority,expires_at)
select user_id,id,'personal','test','Fixture','Private','overview-'||n,case when n=2 then 0 else 2 end,
 case when n=3 then now()-interval '1 hour' end from public.workflow_runs cross join generate_series(1,3) n
 where idempotency_key='qa150';
set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('qa.owner'),'role','authenticated','aal','aal1')::text,true);
select throws_ok('select public.owned_overview_attention()','42501','fresh_mfa_required','AAL1 refused');
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('qa.owner'),'role','authenticated','aal','aal2')::text,true);
select is(public.owned_overview_attention()->>'userId',current_setting('qa.owner'),'Owner scoped');
select is((select array_agg(v->>'deduplication_key') from jsonb_array_elements(public.owned_overview_attention()->'items') v
 where v->>'deduplication_key' like 'overview-%'),array['overview-2','overview-1'],'Priority ordered, expired hidden');
select ok(not exists(select 1 from jsonb_array_elements(public.owned_overview_attention()->'items') v
 where v ? 'recommended_communication' or v ? 'evidence_reference_ids' or v->>'user_id'<>current_setting('qa.owner')),'No private or foreign fields');
select * from finish();
rollback;
