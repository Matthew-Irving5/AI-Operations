begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(18);

alter table public.app_users drop constraint app_users_email_check;
insert into auth.users(id,email) values
  ('00000000-0000-4000-8000-000000000131','synthetic-radar@example.invalid'),
  ('00000000-0000-4000-8000-000000000132','synthetic-radar-other@example.invalid');
insert into public.app_users(id,email,is_allowed) values
  ('00000000-0000-4000-8000-000000000131','synthetic-radar@example.invalid',true),
  ('00000000-0000-4000-8000-000000000132','synthetic-radar-other@example.invalid',true);
insert into public.evidence_references(id,user_id,source_type,source_url,title,
  retrieved_at,verification_method,confidence)
values ('00000000-0000-4000-8000-000000000133','00000000-0000-4000-8000-000000000131',
  'external_url','https://example.test/release','Synthetic release',
  '2026-12-01T12:00:00Z','authoritative_url','high');
create temp table radar_fixture as select '{
  "claim":"Synthetic release","category":"evaluation","maturity":"preview",
  "overlap":"existing","rationale":"Synthetic rationale","status":"verified",
  "publishedAt":"2026-12-01T10:00:00Z","retrievedAt":"2026-12-01T12:00:00Z",
  "evidence":{"id":"00000000-0000-4000-8000-000000000133"}
}'::jsonb as observation;
create function pg_temp.radar(p_request uuid, p_observation jsonb,
  p_user uuid default '00000000-0000-4000-8000-000000000131')
returns jsonb language sql as $$
  select public.record_career_radar_observation(p_user,'synthetic-tool',p_request,p_observation);
$$;

select ok((select relrowsecurity from pg_class where oid='public.career_radar_observations'::regclass),
  'RLS enabled');
select ok(not has_table_privilege('authenticated','public.career_radar_observations','INSERT'),
  'Browser cannot write observations');
select ok(not has_function_privilege('authenticated',
  'public.record_career_radar_observation(uuid,text,uuid,jsonb)','EXECUTE'),
  'Browser cannot invoke privileged recorder');
select ok(has_function_privilege('service_role',
  'public.record_career_radar_observation(uuid,text,uuid,jsonb)','EXECUTE')
  and not has_function_privilege('anon',
    'public.record_career_radar_observation(uuid,text,uuid,jsonb)','EXECUTE'),
  'Only service role can invoke the recorder');
select ok(not has_function_privilege('service_role','public.career_radar_material_text(text)','EXECUTE')
  and not has_function_privilege('authenticated','public.career_radar_material_text(text)','EXECUTE')
  and not has_function_privilege('anon','public.career_radar_material_text(text)','EXECUTE'),
  'Fingerprint helper remains private');
select ok(not has_table_privilege('authenticated','public.career_radar_observations','SELECT')
  and not has_table_privilege('anon','public.career_radar_observations','SELECT')
  and not has_table_privilege('service_role','public.career_radar_observations',
    'SELECT,INSERT,UPDATE,DELETE')
  and not has_table_privilege('authenticated','public.career_radar_observations',
    'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),
  'Direct table access is restricted to the owner');
select throws_ok($$select pg_temp.radar('00000000-0000-4000-8000-000000000134',
  (select observation from radar_fixture),'00000000-0000-4000-8000-000000000132')$$,
  '42501','radar_evidence_not_owned','Cross-user evidence denied');
select throws_ok($$select pg_temp.radar('00000000-0000-4000-8000-000000000134',
  (select jsonb_set(observation,'{evidence}','null') from radar_fixture))$$,
  '22023','radar_evidence_unconfirmed','Unsupported verification denied');
select is(pg_temp.radar('00000000-0000-4000-8000-000000000134',
  (select observation from radar_fixture))->>'kind','new','First observation is new');
select is((select fingerprint from public.career_radar_observations where revision=1),
  '4d8f2c7504fb3cfaa2196caaab600d7fc97b1487719d21f9061032c3a16a2777',
  'Fingerprint matches the TypeScript canonical SHA-256');
select is(pg_temp.radar('00000000-0000-4000-8000-000000000134',
  (select observation from radar_fixture))->>'replay','true','Same request replays');
select throws_ok($$select pg_temp.radar('00000000-0000-4000-8000-000000000134',
  (select jsonb_set(observation,'{maturity}','"stable"') from radar_fixture))$$,
  '23505','radar_request_conflict','Request identity cannot change payload');
select is(pg_temp.radar('00000000-0000-4000-8000-000000000135',
  (select jsonb_set(observation,'{rationale}','"Rechecked"') from radar_fixture))->>'kind',
  'unchanged','Rationale alone does not create attention');
select is(pg_temp.radar('00000000-0000-4000-8000-000000000136',
  (select jsonb_set(observation,'{maturity}','"stable"') from radar_fixture))->>'kind',
  'changed','Maturity changes are recorded');
select is(pg_temp.radar('00000000-0000-4000-8000-000000000137',
  (select observation from radar_fixture))->>'kind','changed','Reversion is a material change');
select is((select count(*) from public.career_radar_observations),4::bigint,
  'Replays and rejected requests do not add observations');
select is((select max(revision) from public.career_radar_observations),4,
  'Revision order is durable');
select throws_ok($$select pg_temp.radar('00000000-0000-4000-8000-000000000138',
  (select observation || '{"command":"untrusted"}'::jsonb from radar_fixture))$$,
  '22023','invalid_radar_observation','Unexpected executable fields denied');
select * from finish();
rollback;
