begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select plan(17);
select ok((select relrowsecurity from pg_class where oid='public.health_training_plan_versions'::regclass), 'RLS enabled');
select ok(not has_table_privilege('anon','public.health_training_plan_versions','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'), 'anonymous denied');
select ok(not has_table_privilege('authenticated','public.health_training_plan_versions','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'), 'browser writes denied');
select ok(not has_table_privilege('service_role','public.health_training_plan_versions','UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'), 'service cannot mutate history');
select ok(has_table_privilege('service_role','public.health_training_plan_versions','SELECT')
  and has_table_privilege('service_role','public.health_training_plan_versions','INSERT'), 'service can append versions');
select ok(not has_function_privilege('anon','public.valid_training_sessions(jsonb,date,date)','EXECUTE')
  and not has_function_privilege('authenticated','public.valid_training_sessions(jsonb,date,date)','EXECUTE'), 'validation helper is private');
select ok(has_function_privilege('service_role','public.valid_training_sessions(jsonb,date,date)','EXECUTE'), 'service can validate inserts');
select ok(public.valid_training_sessions('[{"id":"00000000-0000-4000-8000-000000012501","scheduledOn":"2026-12-21","workoutType":"run","targetDurationMinutes":45,"targetLoad":{"value":5,"unit":"rpe"}}]', '2026-12-21','2026-12-27'), 'valid session');
select ok(not public.valid_training_sessions('[{"id":"00000000-0000-4000-8000-000000012501","scheduledOn":"2026-12-28","workoutType":"run","targetDurationMinutes":45,"targetLoad":null}]', '2026-12-21','2026-12-27'), 'date bounded');
select ok(not public.valid_training_sessions('[{"id":"00000000-0000-4000-8000-000000012501","scheduledOn":"2026-12-21","workoutType":"run","targetDurationMinutes":45,"targetLoad":{"value":11,"unit":"rpe"}}]', '2026-12-21','2026-12-27'), 'RPE bounded');

-- Use the existing local allowlisted account without exposing its identity.
create temp table training_fixture as
select id user_id from public.app_users where is_allowed order by id limit 1;
insert into public.health_training_plan_versions(id,user_id,plan_id,version,kind,starts_on,ends_on,source_kind,source_id,sessions)
select '00000000-0000-4000-8000-000000012502',user_id,'00000000-0000-4000-8000-000000012503',1,
  'weekly','2026-12-21','2026-12-27','manual',user_id,
  '[{"id":"00000000-0000-4000-8000-000000012501","scheduledOn":"2026-12-21","workoutType":"run","targetDurationMinutes":45,"targetLoad":null}]'
from training_fixture;
select is((select count(*) from public.health_training_plan_versions where id='00000000-0000-4000-8000-000000012502'),1::bigint,'first version stored');
select throws_ok($$update public.health_training_plan_versions set ends_on='2026-12-26' where id='00000000-0000-4000-8000-000000012502'$$,
  'P0001','training_plan_version_immutable','history immutable');
select throws_ok($$insert into public.health_training_plan_versions(user_id,plan_id,version,supersedes_version_id,kind,starts_on,ends_on,source_kind,source_id,sessions)
select user_id,'00000000-0000-4000-8000-000000012503',2,'00000000-0000-4000-8000-000000012502',
'weekly','2026-12-21','2026-12-27','manual',user_id,
'[{"id":"00000000-0000-4000-8000-000000012501","scheduledOn":"2026-12-21","workoutType":"run","targetDurationMinutes":60,"targetLoad":null}]' from training_fixture$$,
'P0001','training_expected_session_id_reused','cannot reuse historical expected session');
select lives_ok($$insert into public.health_training_plan_versions(id,user_id,plan_id,version,supersedes_version_id,kind,starts_on,ends_on,source_kind,source_id,sessions)
select '00000000-0000-4000-8000-000000012504',user_id,'00000000-0000-4000-8000-000000012503',2,'00000000-0000-4000-8000-000000012502',
'weekly','2026-12-21','2026-12-27','manual',user_id,
'[{"id":"00000000-0000-4000-8000-000000012505","scheduledOn":"2026-12-21","workoutType":"run","targetDurationMinutes":60,"targetLoad":null}]' from training_fixture$$,'new version accepted');

select set_config('request.jwt.claim.sub',(select user_id::text from training_fixture),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id from training_fixture),'aal','aal2')::text,true);
set local role authenticated;
select is((select count(*) from public.health_training_plan_versions where plan_id='00000000-0000-4000-8000-000000012503'),2::bigint,'owner at AAL2 reads both versions');
select set_config('request.jwt.claims',jsonb_build_object('sub',auth.uid(),'aal','aal1')::text,true);
select is((select count(*) from public.health_training_plan_versions where plan_id='00000000-0000-4000-8000-000000012503'),0::bigint,'AAL1 denied');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000012599',true);
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000012599","aal":"aal2"}',true);
select is((select count(*) from public.health_training_plan_versions where plan_id='00000000-0000-4000-8000-000000012503'),0::bigint,'foreign user cannot read versions');
reset role;
select * from finish();
rollback;
