begin;
do $fixture$
declare
  owner_id uuid := '00000000-0000-0000-0000-000000000101';
  owner_email text;
begin
  select (regexp_match(pg_get_constraintdef(oid), $pattern$'([^']+)'$pattern$))[1]
    into owner_email
  from pg_constraint
  where conrelid = 'public.app_users'::regclass
    and conname = 'app_users_email_check';

  if exists (select from public.app_users where is_allowed) then return; end if;
  if not exists (select 1 from auth.users where id = owner_id) then
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at
    ) values (
      '00000000-0000-0000-0000-000000000000', owner_id,
      'authenticated', 'authenticated', owner_email,
      crypt('synthetic-only', gen_salt('bf')), now(), '{}'::jsonb, '{}'::jsonb,
      now(), now()
    );
  end if;

  insert into public.app_users(id, email, is_allowed)
  select id, email, true from auth.users where id = owner_id
  on conflict (id) do update set is_allowed = true;
end;
$fixture$;

insert into public.workflow_runs(
  id, user_id, workflow_definition_id, status, trigger, correlation_id,
  idempotency_key, requested_at, completed_at
)
select
  '00000000-0000-4000-8000-000000000303',
  (select id from public.app_users where is_allowed limit 1),
  id, 'succeeded', 'schedule', '00000000-0000-4000-8000-000000000404',
  'procurement-synthetic-run', now() - interval '1 hour', now()
from public.workflow_definitions
where code = 'procurement-on-demand-research'
on conflict do nothing;

insert into public.reports(
  id, user_id, run_id, report_type, title, summary, markdown,
  structured_metrics, status
)
values (
  '00000000-0000-4000-8000-000000000505',
  (select id from public.app_users where is_allowed limit 1),
  '00000000-0000-4000-8000-000000000303',
  'procurement-on-demand-research', 'Synthetic report',
  'Synthetic report for access contract coverage.', '# Synthetic report',
  '{"synthetic":true}'::jsonb, 'validated'
)
on conflict (id) do nothing;
select plan(12);
insert into public.on_demand_research_runs(user_id,manager_code,hard_cap_minor,search_limit,model_ceiling,request,workflow_run_id)
values((select id from public.app_users where is_allowed limit 1),'procurement',100,3,'gpt-5.6-luna',
'{"currency":"GBP","maxTotalCostMinor":200,"requirements":[{"id":"size","kind":"hard","label":"Size"}]}',
'00000000-0000-4000-8000-000000000303');

create temporary table fixture as
select workflow_run_id run_id,'00000000-0000-4000-8000-000000000505'::uuid report_id,
jsonb_build_object('version',1,'request',request,'correlationId','00000000-0000-4000-8000-000000000404',
 'provenance',sources,'selectedCandidateId','a1','bestValueCandidateId','a1',
 'candidates',(select jsonb_agg(jsonb_build_object('id','a'||n,'title','Desk','offer',jsonb_build_object('currency','GBP','sourceUrls',jsonb_build_array('https://example.org')))) from generate_series(1,20)n),
 'results',(select jsonb_agg(jsonb_build_object('candidateId','a'||n,'status','eligible','rank',n,'totalCostMinor',100,'exclusionReasons','[]'::jsonb)) from generate_series(1,20)n)
) decision,sources
from public.on_demand_research_runs cross join (select '[{"id":"00000000-0000-4000-8000-000000000909","url":"https://example.org","retrievedAt":"2026-10-01T01:00:00Z"}]'::jsonb sources) s
where workflow_run_id='00000000-0000-4000-8000-000000000303';
select ok(not has_function_privilege('authenticated','public.commit_procurement_decision(uuid,uuid,integer,jsonb,jsonb)','execute'),'browser denied');
select ok(not has_function_privilege('anon','public.commit_procurement_decision(uuid,uuid,integer,jsonb,jsonb)','execute'),'anonymous denied');
grant select on fixture to service_role;
set local role service_role;
select throws_ok($$select public.commit_procurement_decision(run_id,report_id,1,decision||'{"actions":["purchase"]}',sources) from fixture$$,'P0001','invalid_procurement_snapshot','no actions');
select throws_ok($$select public.commit_procurement_decision(run_id,report_id,1,decision||'{"request":{}}',sources) from fixture$$,'P0001','invalid_procurement_snapshot','no untrusted revision');
select throws_ok($$select public.commit_procurement_decision(run_id,report_id,1,decision||'{"selectedCandidateId":"missing"}',sources) from fixture$$,'P0001','invalid_procurement_selection','winner must be eligible');
select lives_ok($$select public.commit_procurement_decision(run_id,report_id,1,decision,sources) from fixture$$,'accept twenty candidates');
select lives_ok($$select public.commit_procurement_decision(run_id,report_id,1,decision,sources) from fixture$$,'replay');
select throws_ok($$select public.commit_procurement_decision(run_id,report_id,1,decision||'{"rationale":"changed"}',sources) from fixture$$,'P0001','procurement_decision_idempotency_conflict','no changed replay');
reset role;
select is((select count(*) from public.procurement_recommendations where research_run_id in (select id from public.on_demand_research_runs where workflow_run_id=(select run_id from fixture))),20::bigint,'no duplicate rows');
select is((select count(*) from public.research_sources where citation_text='00000000-0000-4000-8000-000000000909' and retrieved_at='2026-10-01T01:00:00Z'),1::bigint,'original source time once');
create temp table revision as
select public.create_procurement_revision_request(
 a.user_id,w.workflow_definition_id,'procurement',1,'gpt-5.6-luna',3,'ai82-revision',
 a.request||'{"maxTotalCostMinor":50}',a.id) run_id
from public.on_demand_research_runs a join public.workflow_runs w on w.id=a.workflow_run_id
where w.id=(select run_id from fixture);
select ok(exists(select from public.on_demand_research_runs child
 join public.on_demand_research_runs parent on child.revises_research_run_id=parent.id
 join fixture on fixture.run_id=parent.workflow_run_id
 where child.workflow_run_id=(select run_id from revision)
 and child.request->>'maxTotalCostMinor'='50'
 and parent.decision_record=fixture.decision and child.decision_record is null),'revision preserves immutable parent');
select throws_ok($$select public.commit_procurement_decision(run_id,report_id,1,'{"candidates":[],"recommendations":[]}',sources) from fixture$$,'P0001','procurement_decision_idempotency_conflict','legacy format still reaches replay check');
select * from finish();
rollback;
