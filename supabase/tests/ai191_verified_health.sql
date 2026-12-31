begin;
select no_plan();
select set_config('qa.owner',(select id::text from public.app_users where is_allowed limit 1),true);
create function pg_temp.sample(n integer) returns text language sql as $$
select jsonb_build_object('idempotencyKey','qa191-upload','collectedFrom','2026-12-01T00:00:00Z',
  'collectedTo','2026-12-02T00:00:00Z','samples',jsonb_build_array(jsonb_build_object(
    'externalId','qa191','metric','steps','observedAt','2026-12-01T01:00:00Z','value',n,'unit','count')))::text
$$;
create function pg_temp.receipt(n integer) returns jsonb language sql as $$
select jsonb_build_object('ok',true,'userId',current_setting('qa.owner'),'bytes',octet_length(pg_temp.sample(n)),
  'mimeType','application/json','sha256',h,'key','staging/'||current_setting('qa.owner')||
  '/health/2026/12/02/raw-health-export/'||left(h,2)||'/'||left(h,8)||'-'||substr(h,9,4)||'-5'||substr(h,14,3)||
  '-8'||substr(h,18,3)||'-'||substr(h,21,12)||'-export.json')
from (select encode(sha256(convert_to(pg_temp.sample(n),'UTF8')),'hex') as h) d
$$;
create function pg_temp.commit_sample(n integer) returns jsonb language sql as $$
select public.commit_verified_health(current_setting('qa.owner')::uuid,pg_temp.sample(n),pg_temp.receipt(n))
$$;
set local role authenticated;
select throws_ok('select pg_temp.commit_sample(1)','42501',null,'Browser cannot persist');
set local role service_role;
select throws_ok('select public.commit_verified_health(gen_random_uuid(),pg_temp.sample(1),pg_temp.receipt(1))','42501',null,'Unknown owner');
select throws_ok('select public.commit_verified_health(current_setting(''qa.owner'')::uuid,pg_temp.sample(2),pg_temp.receipt(1))','22023',null,'Bad hash denied');
select throws_ok('select public.commit_verified_health(current_setting(''qa.owner'')::uuid,pg_temp.sample(1),pg_temp.receipt(1)||jsonb_build_object(''key'',''wrong''))','22023',null,'Wrong key denied');
select is(pg_temp.commit_sample(1)->>'imported','true','Verified bytes persist');
select is(pg_temp.commit_sample(1)->>'replay','true','Exact replay');
select throws_ok('select pg_temp.commit_sample(2)','23505',null,'Different bytes under same import key');
reset role;
select is((select count(*) from public.health_samples s join public.health_imports i on i.id=s.import_id
  join public.source_objects o on o.id=i.source_object_id and o.user_id=i.user_id and o.sha256=i.payload_sha256
  where s.external_id='qa191' and i.status='processed'),1::bigint,'One sample with verified provenance');
select * from finish();
rollback;
