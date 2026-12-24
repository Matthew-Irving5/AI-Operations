begin;
select no_plan();

create temporary table ai130_owner(id uuid primary key) on commit drop;
do $$
declare v_email text; v_id uuid;
begin
  select (regexp_match(pg_get_constraintdef(oid), $p$'([^']+)'$p$))[1]
    into v_email from pg_constraint
    where conrelid='public.app_users'::regclass and conname='app_users_email_check';
  select id into v_id from public.app_users where lower(email)=lower(v_email);
  if v_id is null then
    v_id := '00000000-0000-4000-8000-000000013001';
    insert into auth.users(id) values(v_id);
    insert into public.app_users(id,email,is_allowed) values(v_id,v_email,true);
  end if;
  insert into ai130_owner values(v_id);
end $$;

create function pg_temp.ai130_evidence(p_user uuid) returns jsonb language sql as $$
  select jsonb_build_object(
    'contractVersion',1,'id','00000000-0000-4000-8000-000000013002','userId',p_user,
    'sourceType','external_url','sourceObjectId',null,'researchSourceId',null,
    'sourceRecordTable',null,'sourceRecordId',null,'sourceUrl','https://jobs.example.test/posting',
    'sourceKey',null,'title','Synthetic listing','sha256',null,
    'capturedAt',now(),'retrievedAt',now(),'verificationMethod','authoritative_url',
    'confidence','high','expiresAt',null,'workflowRunId',null,'aiCallId',null,
    'traceEventId',null,'promptVersionId',null,'modelId',null,'provenance','{}'::jsonb,
    'createdAt',now()
  )
$$;
create temporary table ai130_posting as
select jsonb_build_object(
  'company','Synthetic Company','role','Platform Engineer','workMode','remote',
  'location','United Kingdom','experience','Three years',
  'salary',jsonb_build_object('minMinor',5000000,'maxMinor',6500000,'currency','GBP',
    'evidence',pg_temp.ai130_evidence(id)),
  'postedAt',now()-interval '1 day','applicationUrl','https://jobs.example.test/apply',
  'deadlineAt',null,'evidence',jsonb_build_array(pg_temp.ai130_evidence(id)),
  'uncertainty','[]'::jsonb
) as value from ai130_owner;

select ok(not has_table_privilege('anon','public.career_opportunities','select,insert,update')
  and not has_table_privilege('authenticated','public.career_opportunities','insert,update'),
  'browser roles cannot directly write opportunity evidence');
select is(
  (select array_agg(a.attname::text order by a.attname)
   from pg_attribute a cross join lateral aclexplode(a.attacl) x
   where a.attrelid='public.career_opportunities'::regclass
     and x.grantee='service_role'::regrole and x.privilege_type='INSERT' and not x.is_grantable),
  array['id','opportunity_evidence','organisation','retrieved_at','source_url','title','user_id'],
  'service role has exactly the seven non-grantable posting insert columns');
select ok(not has_table_privilege('service_role','public.career_opportunities','insert'),
  'posting writer cannot supply arbitrary columns');
select ok((select relrowsecurity from pg_class where oid='public.career_opportunities'::regclass),
  'opportunity rows remain protected by RLS');

do $$ begin
  perform set_config('ai130.owner',(select id::text from ai130_owner),true);
  perform set_config('ai130.posting',(select value::text from ai130_posting),true);
end $$;
set local role service_role;
select lives_ok($$insert into public.career_opportunities(
  id,user_id,title,organisation,source_url,retrieved_at,opportunity_evidence
) values (
  '00000000-0000-4000-8000-000000013003',current_setting('ai130.owner')::uuid,
  'Platform Engineer','Synthetic Company','https://jobs.example.test/posting',now(),
  current_setting('ai130.posting')::jsonb
)$$,'service role persists the sourced posting');
reset role;

select is((select opportunity_evidence from public.career_opportunities
  where id='00000000-0000-4000-8000-000000013003'),(select value from ai130_posting),
  'typed evidence, salary provenance and uncertainty round-trip intact');
select throws_ok($$update public.career_opportunities
  set opportunity_evidence=jsonb_set(opportunity_evidence,'{evidence,0,sourceType}','"invented"')
  where id='00000000-0000-4000-8000-000000013003'$$,
  '23514',null,'unknown evidence source types are rejected');
select throws_ok($$update public.career_opportunities
  set opportunity_evidence=jsonb_set(opportunity_evidence,'{salary,maxMinor}','9007199254740992')
  where id='00000000-0000-4000-8000-000000013003'$$,
  '23514',null,'salary minor units must fit a safe integer');
select throws_ok($$update public.career_opportunities
  set opportunity_evidence=jsonb_set(opportunity_evidence,'{uncertainty}','[1]')
  where id='00000000-0000-4000-8000-000000013003'$$,
  '23514',null,'uncertainty must contain text');
select throws_ok($$update public.career_opportunities
  set opportunity_evidence=jsonb_set(opportunity_evidence,'{applicationUrl}','"https://user:pass@jobs.example.test/apply"')
  where id='00000000-0000-4000-8000-000000013003'$$,
  '23514',null,'application URLs cannot contain credentials');
select throws_ok($$update public.career_opportunities
  set opportunity_evidence=jsonb_set(opportunity_evidence,'{evidence,0,userId}',
    '"00000000-0000-4000-8000-000000013099"')
  where id='00000000-0000-4000-8000-000000013003'$$,
  '23514',null,'another owner cannot be referenced by listing evidence');
select throws_ok($$update public.career_opportunities
  set opportunity_evidence=jsonb_set(opportunity_evidence,'{salary,evidence,userId}',
    '"00000000-0000-4000-8000-000000013099"')
  where id='00000000-0000-4000-8000-000000013003'$$,
  '23514',null,'another owner cannot be referenced by salary evidence');
select throws_ok($$update public.career_opportunities
  set opportunity_evidence=jsonb_set(opportunity_evidence,'{evidence,0}', '{}')
  where id='00000000-0000-4000-8000-000000013003'$$,
  '23514',null,'unowned evidence is rejected');
select throws_ok($$update public.career_opportunities
  set opportunity_evidence=jsonb_set(opportunity_evidence,'{salary,minMinor}','7000000')
  where id='00000000-0000-4000-8000-000000013003'$$,
  '23514',null,'inverted salary ranges are rejected');
select throws_ok($$update public.career_opportunities
  set opportunity_evidence=jsonb_set(opportunity_evidence,'{salary,evidence,verificationMethod}','"model_inference"')
  where id='00000000-0000-4000-8000-000000013003'$$,
  '23514',null,'inferred compensation cannot be persisted as sourced salary');
select throws_ok($$update public.career_opportunities
  set opportunity_evidence=jsonb_set(opportunity_evidence,'{applicationUrl}','"http://jobs.example.test/apply"')
  where id='00000000-0000-4000-8000-000000013003'$$,
  '23514',null,'application URL must use HTTPS');
select throws_ok($$update public.career_opportunities
  set opportunity_evidence=jsonb_set(opportunity_evidence,'{workMode}','"invented"')
  where id='00000000-0000-4000-8000-000000013003'$$,
  '23514',null,'invalid work mode is rejected');
select throws_ok($$update public.career_opportunities set title='Different role'
  where id='00000000-0000-4000-8000-000000013003'$$,
  '23514',null,'summary and typed role cannot diverge');
select lives_ok($$update public.career_opportunities
  set opportunity_evidence=jsonb_set(opportunity_evidence,'{salary}','null')
  where id='00000000-0000-4000-8000-000000013003'$$,
  'unknown compensation remains null');
select lives_ok($$insert into public.career_opportunities(
  id,user_id,title,source_url,retrieved_at
) values ('00000000-0000-4000-8000-000000013004',(select id from ai130_owner),
  'Legacy role','https://jobs.example.test/legacy',now())$$,'legacy rows remain readable');

set local role authenticated;
select throws_ok($$select * from public.career_opportunities$$,'42501',null,
  'authenticated browser cannot read the service-owned table directly');
select throws_ok($$update public.career_opportunities set title='Changed'$$,'42501',null,
  'authenticated browser cannot modify evidence directly');
reset role;

select * from finish();
rollback;
