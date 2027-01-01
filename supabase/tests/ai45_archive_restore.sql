begin;
select no_plan();
select set_config('qa.owner',(select id::text from public.app_users where is_allowed limit 1),true);
select set_config('qa.digest',encode(sha256(convert_to('synthetic,89','UTF8')),'hex'),true);
select set_config('qa.key','staging/'||current_setting('qa.owner')||'/finance/2026/12/29/statement/'||
 left(current_setting('qa.digest'),2)||'/29122026-0089-4000-8000-000000000005-restore.csv',true);
savepoint export_fixture;
insert into public.source_objects(id,user_id,r2_key,sha256,size_bytes,mime_type,data_classification,source,captured_at)
values('29122026-0089-4000-8000-000000000005',current_setting('qa.owner')::uuid,current_setting('qa.key'),
 current_setting('qa.digest'),12,'text/csv','highly_sensitive','finance_upload',now());
insert into public.trace_events(id,user_id,correlation_id,event_type,redacted_payload,archive_reference)
values('29122026-0089-4000-8000-000000000006',current_setting('qa.owner')::uuid,gen_random_uuid(),'restore_fixture','{}',
 jsonb_build_object('objectKey',current_setting('qa.key'),'sha256',current_setting('qa.digest'),'sizeBytes',12,'contentType','text/csv'));
insert into public.workflow_runs(id,user_id,workflow_definition_id,status,trigger,idempotency_key)
select '29122026-0089-4000-8000-000000000001',current_setting('qa.owner')::uuid,id,'queued','test','qa89'
from public.workflow_definitions where code='systems-daily-cost-capacity';
insert into public.reports(id,user_id,run_id,title,summary,report_type,markdown,status)
values ('29122026-0089-4000-8000-000000000002',current_setting('qa.owner')::uuid,'29122026-0089-4000-8000-000000000001','QA','QA','systems-daily-cost-capacity','QA','completed');
insert into public.report_sections(id,report_id,code,title,content,display_order)
values('29122026-0089-4000-8000-000000000003','29122026-0089-4000-8000-000000000002','qa','Summary','QA',1);
insert into public.evidence_references(id,user_id,source_type,source_url,title,verification_method,confidence,trace_event_id)
values('29122026-0089-4000-8000-000000000004',current_setting('qa.owner')::uuid,'external_url','https://example.org/qa','QA','authoritative_url','high','29122026-0089-4000-8000-000000000006');
insert into public.evidence_links(user_id,entity_type,entity_id,evidence_reference_id,relation)
values(current_setting('qa.owner')::uuid,'report_section','29122026-0089-4000-8000-000000000003','29122026-0089-4000-8000-000000000004','supports');
-- The psql variable survives rollback. Restore only after the synthetic IDs are absent.
select jsonb_build_object('version',1,'migration',(select max(version) from supabase_migrations.schema_migrations),
 'source',to_jsonb(s),'trace',to_jsonb(t),'evidence',to_jsonb(e),'link',to_jsonb(l),
 'section',to_jsonb(b),'report',to_jsonb(r),'run',to_jsonb(w)) as snapshot
 from public.source_objects s join public.trace_events t on t.user_id=s.user_id and t.archive_reference->>'objectKey'=s.r2_key
 join public.evidence_references e on e.trace_event_id=t.id and e.user_id=t.user_id
 join public.evidence_links l on l.evidence_reference_id=e.id and l.user_id=e.user_id
 join public.report_sections b on b.id=l.entity_id join public.reports r on r.id=b.report_id and r.user_id=l.user_id
 join public.workflow_runs w on w.id=r.run_id and w.user_id=r.user_id
 where s.id='29122026-0089-4000-8000-000000000005'
\gset
rollback to export_fixture;
select is((select count(*) from public.source_objects where id=(:'snapshot'::jsonb#>>'{source,id}')::uuid),0::bigint,'Empty restore target');
select is(:'snapshot'::jsonb->>'migration',(select max(version) from supabase_migrations.schema_migrations),'Migration version matches');
insert into public.source_objects select * from jsonb_populate_record(null::public.source_objects,:'snapshot'::jsonb->'source');
insert into public.trace_events select * from jsonb_populate_record(null::public.trace_events,:'snapshot'::jsonb->'trace');
insert into public.workflow_runs select * from jsonb_populate_record(null::public.workflow_runs,:'snapshot'::jsonb->'run');
insert into public.reports select * from jsonb_populate_record(null::public.reports,:'snapshot'::jsonb->'report');
insert into public.report_sections select * from jsonb_populate_record(null::public.report_sections,:'snapshot'::jsonb->'section');
insert into public.evidence_references select * from jsonb_populate_record(null::public.evidence_references,:'snapshot'::jsonb->'evidence');
insert into public.evidence_links select * from jsonb_populate_record(null::public.evidence_links,:'snapshot'::jsonb->'link');
select is((select count(*) from public.source_objects s join public.trace_events t
 on s.user_id=t.user_id and t.archive_reference->>'objectKey'=s.r2_key and t.archive_reference->>'sha256'=s.sha256
 join public.evidence_references e on e.user_id=t.user_id and e.trace_event_id=t.id
 where s.r2_key=current_setting('qa.key') and s.sha256=current_setting('qa.digest')),1::bigint,'Exact source, trace and evidence linkage');
insert into public.mfa_reauthentication_events(user_id,method) values(current_setting('qa.owner')::uuid,'totp');
set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('qa.owner'),'role','authenticated','aal','aal2',
  'amr',jsonb_build_array(jsonb_build_object('method','totp','timestamp',floor(extract(epoch from now())))))::text,true);
select is(public.authorize_archive_download(current_setting('qa.key'),public.create_mfa_action_gate('archive_download'),gen_random_uuid())->>'sha256',current_setting('qa.digest'),'Owner download resolves exact digest');
select is((select x#>>'{sources,0,id}' from public.owned_report_sections(array['29122026-0089-4000-8000-000000000002']::uuid[]) x),'29122026-0089-4000-8000-000000000004','Owner reads restored evidence');
select is((select archive_reference->>'objectKey' from public.trace_events where id='29122026-0089-4000-8000-000000000006'),current_setting('qa.key'),'Trace is application readable');
reset role;
select * from finish();
rollback;
