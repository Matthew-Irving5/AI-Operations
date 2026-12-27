begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select plan(22);

select ok((select relrowsecurity from pg_class where oid='public.health_training_session_outcomes'::regclass), 'RLS enabled');
select ok(not has_table_privilege('anon','public.health_training_session_outcomes','SELECT,INSERT,UPDATE,DELETE'), 'anonymous denied');
select ok(has_table_privilege('authenticated','public.health_training_session_outcomes','SELECT')
  and not has_table_privilege('authenticated','public.health_training_session_outcomes','INSERT,UPDATE,DELETE'), 'browser read only');
select ok(has_table_privilege('service_role','public.health_training_session_outcomes','SELECT')
  and has_table_privilege('service_role','public.health_training_session_outcomes','INSERT')
  and not has_table_privilege('service_role','public.health_training_session_outcomes','UPDATE,DELETE'), 'service append only');

create temp table fixture as select id user_id from public.app_users where is_allowed order by id limit 1;
insert into public.health_training_plan_versions(id,user_id,plan_id,version,kind,starts_on,ends_on,source_kind,source_id,sessions)
select '00000000-0000-4000-8000-000000012601',user_id,'00000000-0000-4000-8000-000000012602',1,
'weekly','2026-12-21','2026-12-27','manual',user_id,
'[{"id":"00000000-0000-4000-8000-000000012603","scheduledOn":"2026-12-21","workoutType":"run","targetDurationMinutes":45,"targetLoad":null},{"id":"00000000-0000-4000-8000-000000012611","scheduledOn":"2026-12-22","workoutType":"run","targetDurationMinutes":30,"targetLoad":null}]'
from fixture;

insert into public.health_training_session_outcomes(id,user_id,plan_version_id,expected_session_id,revision,status,source_kind,source_id,recorded_at)
select '00000000-0000-4000-8000-000000012604',user_id,'00000000-0000-4000-8000-000000012601',
'00000000-0000-4000-8000-000000012603',1,'skipped','manual',user_id,'2026-12-22T10:00:00Z' from fixture;
select is((select status from public.health_training_session_outcomes where id='00000000-0000-4000-8000-000000012604'),
  'skipped','skipped recorded independently');
select throws_ok($$update public.health_training_session_outcomes set status='missed'
  where id='00000000-0000-4000-8000-000000012604'$$,'P0001','training_outcome_immutable','original cannot be edited');
select lives_ok($$insert into public.health_training_session_outcomes
(id,user_id,plan_version_id,expected_session_id,revision,supersedes_outcome_id,status,source_kind,source_id,manual_override,recorded_at)
select '00000000-0000-4000-8000-000000012605',user_id,'00000000-0000-4000-8000-000000012601',
'00000000-0000-4000-8000-000000012603',2,'00000000-0000-4000-8000-000000012604','missed','manual',user_id,true,'2026-12-23T10:00:00Z'
from fixture$$,'manual correction appended');
select is((select count(*) from public.health_training_session_outcomes
  where plan_version_id='00000000-0000-4000-8000-000000012601'),2::bigint,'both revisions retained');
select throws_ok($$insert into public.health_training_session_outcomes
(user_id,plan_version_id,expected_session_id,revision,supersedes_outcome_id,status,source_kind,source_id,manual_override,recorded_at)
select user_id,'00000000-0000-4000-8000-000000012601','00000000-0000-4000-8000-000000012603',3,
'00000000-0000-4000-8000-000000012604','missed','manual',user_id,true,'2026-12-24T10:00:00Z' from fixture$$,
'P0001','training_outcome_revision_invalid','correction must reference previous revision');
select throws_ok($$insert into public.health_training_session_outcomes
(user_id,plan_version_id,expected_session_id,revision,status,source_kind,source_id)
select user_id,'00000000-0000-4000-8000-000000012601','00000000-0000-4000-8000-000000012699',1,'missed','manual',user_id
from fixture$$,'P0001','training_expected_session_not_found','unknown expected session denied');
select throws_ok($$insert into public.health_training_session_outcomes
(user_id,plan_version_id,expected_session_id,revision,status,source_kind,source_id)
select user_id,'00000000-0000-4000-8000-000000012601','00000000-0000-4000-8000-000000012603',3,'completed',
'health_sample','00000000-0000-4000-8000-000000012698' from fixture$$,
'P0001','training_sample_owner_mismatch','foreign sample denied');
select ok(not has_function_privilege('authenticated','public.enforce_training_session_outcome()','EXECUTE'),
  'trigger function not exposed');
select set_config('request.jwt.claim.sub',(select user_id::text from fixture),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id from fixture),'aal','aal2')::text,true);
set local role authenticated;
select is((select count(*) from public.health_training_session_outcomes
  where plan_version_id='00000000-0000-4000-8000-000000012601'),2::bigint,'owner reads revisions');
select set_config('request.jwt.claims',jsonb_build_object('sub',auth.uid(),'aal','aal1')::text,true);
select is((select count(*) from public.health_training_session_outcomes
  where plan_version_id='00000000-0000-4000-8000-000000012601'),0::bigint,'AAL1 denied');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000012697',true);
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000012697","aal":"aal2"}',true);
select is((select count(*) from public.health_training_session_outcomes
  where plan_version_id='00000000-0000-4000-8000-000000012601'),0::bigint,'foreign principal denied');
reset role;
select ok((select count(*) from public.health_training_session_outcomes
  where id='00000000-0000-4000-8000-000000012604' and status='skipped')=1,'original status unchanged');
select ok((select count(*) from public.health_training_session_outcomes
  where id='00000000-0000-4000-8000-000000012605' and manual_override)=1,'override retained');
select lives_ok($$insert into public.health_training_session_outcomes
(id,user_id,plan_version_id,expected_session_id,revision,supersedes_outcome_id,status,actual_id,observed_at,duration_minutes,load_value,load_unit,source_kind,source_id,manual_override,recorded_at)
select '00000000-0000-4000-8000-000000012606',user_id,'00000000-0000-4000-8000-000000012601',
'00000000-0000-4000-8000-000000012603',3,'00000000-0000-4000-8000-000000012605','completed',
'00000000-0000-4000-8000-000000012608','2026-12-22T09:00:00Z',42,5,'rpe','manual',user_id,true,'2026-12-24T10:00:00Z'
from fixture$$,'completed correction with actual duration and load');
select lives_ok($$insert into public.health_training_session_outcomes
(id,user_id,plan_version_id,expected_session_id,revision,supersedes_outcome_id,status,rescheduled_to,source_kind,source_id,manual_override,recorded_at)
select '00000000-0000-4000-8000-000000012607',user_id,'00000000-0000-4000-8000-000000012601',
'00000000-0000-4000-8000-000000012603',4,'00000000-0000-4000-8000-000000012606','rescheduled',
'2026-12-25','manual',user_id,true,'2026-12-25T10:00:00Z' from fixture$$,'reschedule recorded distinctly');
select throws_ok($$insert into public.health_training_session_outcomes
(user_id,plan_version_id,expected_session_id,revision,supersedes_outcome_id,status,rescheduled_to,source_kind,source_id,manual_override,recorded_at)
select user_id,'00000000-0000-4000-8000-000000012601','00000000-0000-4000-8000-000000012603',5,
'00000000-0000-4000-8000-000000012607','missed','2026-12-26','manual',user_id,true,'2026-12-26T10:00:00Z'
from fixture$$,'23514',null,'missed cannot carry reschedule date');
insert into public.health_samples(id,user_id,source,external_id,metric,observed_at,value,unit)
select '00000000-0000-4000-8000-000000012610',user_id,'manual','ai125-synthetic-sample','duration',
  '2026-12-22T09:00:00Z',30,'minutes' from fixture;
grant select on fixture to service_role;
set local role service_role;
select lives_ok($$insert into public.health_training_session_outcomes
(user_id,plan_version_id,expected_session_id,revision,supersedes_outcome_id,status,source_kind,source_id,manual_override,recorded_at)
select user_id,'00000000-0000-4000-8000-000000012601','00000000-0000-4000-8000-000000012603',5,
'00000000-0000-4000-8000-000000012607','missed','manual',user_id,true,'2026-12-26T10:00:00Z' from fixture$$,
'service role can append a validated correction');
select lives_ok($$insert into public.health_training_session_outcomes
(user_id,plan_version_id,expected_session_id,revision,status,actual_id,observed_at,duration_minutes,source_kind,source_id,recorded_at)
select user_id,'00000000-0000-4000-8000-000000012601','00000000-0000-4000-8000-000000012611',1,
'completed','00000000-0000-4000-8000-000000012612','2026-12-22T09:00:00Z',30,'health_sample',
'00000000-0000-4000-8000-000000012610','2026-12-26T10:00:00Z' from fixture$$,
'service can append an owned health sample without broad health table access');
reset role;
select * from finish();
rollback;
