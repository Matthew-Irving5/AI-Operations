-- Isolated local browser fixtures for AI-146. No provider calls or generated messages.
-- The synthetic owner is created by supabase/seed.sql. IDs are reserved for this fixture.
begin;
with fixture as (
  select n,
    ('29122026-0146-4000-8000-' || lpad(n::text,12,'0'))::uuid as id,
    (array['finance','career','systems','travel'])[1 + (n-1)%4] as manager,
    case when n%2=0 then 'gmail' else 'web_chat' end as channel,
    timestamptz '2026-12-01 12:00:00+00' - n * interval '1 hour' as activity
  from generate_series(1,32) n
)
insert into public.conversations(id,user_id,originating_channel,originating_manager_code,
  current_manager_code,subject,gmail_thread_id,correlation_id,created_at,updated_at)
select id,'00000000-0000-0000-0000-000000000101',channel::public.conversation_origin_channel,
  manager,manager,'QA conversation ' || lpad(n::text,2,'0') || ' · ' || manager,
  case when channel='gmail' then 'qa-ai146-thread-' || n else null end,id,
  activity - interval '1 day',activity
from fixture on conflict(id) do nothing;

insert into public.conversation_participants(id,conversation_id,user_id,kind,role,manager_code)
select ('29122026-0147-4000-8000-' || lpad((n*2+k)::text,12,'0'))::uuid,
  ('29122026-0146-4000-8000-' || lpad(n::text,12,'0'))::uuid,
  '00000000-0000-0000-0000-000000000101',case when k=0 then 'user' else 'manager' end,
  case when k=0 then 'owner' else 'member' end,
  case when k=0 then null else (array['finance','career','systems','travel'])[1+(n-1)%4] end
from generate_series(1,32) n cross join generate_series(0,1) k
on conflict(id) do nothing;

with fixture as (
  select n,k,('29122026-0146-4000-8000-' || lpad(n::text,12,'0'))::uuid as conversation_id,
    (array['finance','career','systems','travel'])[1+(n-1)%4] as manager,
    case when n%2=0 then 'gmail' else 'web_chat' end as channel,
    case when n=1 and k=2 then 'Synthetic handoff from Finance to Career. Review the linked report and its evidence.' when n=1 and k=3 then '# Synthetic finance report' || E'\n\n' || repeat('This synthetic observation describes the review findings and their supporting evidence. ',24) else 'Synthetic QA message ' || n || '/' || k end as body
  from generate_series(1,32) n cross join generate_series(1,3) k
)
insert into public.conversation_messages(id,conversation_id,user_id,direction,sender_kind,manager_code,
  channel,semantic_type,authority,body_text,body_sha256,deduplication_key,processing_status,
  correlation_id,created_at)
select ('29122026-0148-4000-8000-' || lpad((n*10+k)::text,12,'0'))::uuid,
  conversation_id,'00000000-0000-0000-0000-000000000101',
  case when k=1 then 'inbound' else 'outbound' end,
  case when k=1 then 'user' else 'manager' end::public.conversation_sender_kind,
  case when k=1 then null else manager end,channel::public.conversation_channel,'response',
  case when k=1 then 'verified_user' else 'agent_generated' end::public.conversation_authority,
  body,encode(sha256(convert_to(body,'UTF8')),'hex'),'qa-ai146-message-' || n || '-' || k,
  'processed',conversation_id,
  timestamptz '2026-12-01 12:00:00+00' - n * interval '1 hour' - (3-k) * interval '1 minute'
from fixture on conflict(id) do nothing;

-- Each thread has two outbound messages. Alternate between zero, one and two read.
insert into public.conversation_read_receipts(user_id,conversation_id,item_kind,item_id,read_at)
select '00000000-0000-0000-0000-000000000101',
  ('29122026-0146-4000-8000-' || lpad(n::text,12,'0'))::uuid,'message',
  ('29122026-0148-4000-8000-' || lpad((n*10+k)::text,12,'0'))::uuid,
  timestamptz '2026-12-02 12:00:00+00'
from generate_series(1,32) n cross join generate_series(2,3) k
where (n%3=1 and k=2) or n%3=2
on conflict do nothing;
-- AI-147: one long report and a requested handoff on conversation 01.
-- Typed links point to owner-scoped records. No provider or send is invoked.
insert into public.workflow_runs(id,user_id,workflow_definition_id,status,trigger,correlation_id,
  idempotency_key,requested_at,completed_at)
select '29122026-0149-4000-8000-000000000001','00000000-0000-0000-0000-000000000101',
  id,'succeeded','on_demand','29122026-0146-4000-8000-000000000001',
  'qa-ai147-report-run',timestamptz '2026-12-01 10:00:00+00',timestamptz '2026-12-01 10:30:00+00'
from public.workflow_definitions where code='finance-daily-close'
on conflict(id) do nothing;
insert into public.reports(id,user_id,run_id,report_type,title,summary,markdown,structured_metrics,status,created_at)
values ('29122026-0149-4000-8000-000000000002','00000000-0000-0000-0000-000000000101',
  '29122026-0149-4000-8000-000000000001','finance-daily-close','Synthetic AI-147 finance report',
  'Synthetic report for transcript context.', '# Synthetic finance report' || E'\n\n' ||
  repeat('This synthetic observation describes the review findings and their supporting evidence. ',24),
  '{"synthetic":true}'::jsonb,'validated',timestamptz '2026-12-01 10:30:00+00')
on conflict(id) do nothing;
insert into public.evidence_references(id,user_id,source_type,source_key,title,verification_method,
  confidence,workflow_run_id,provenance,created_at)
values ('29122026-0149-4000-8000-000000000003','00000000-0000-0000-0000-000000000101',
  'legacy_reference','qa-ai147-evidence','Synthetic AI-147 evidence','derived_deterministically','high',
  '29122026-0149-4000-8000-000000000001','{"synthetic":true}'::jsonb,timestamptz '2026-12-01 10:30:00+00')
on conflict(id) do nothing;
insert into public.conversation_handoffs(id,conversation_id,user_id,from_manager_code,to_manager_code,
  status,reason,source_message_id,correlation_id,idempotency_key,initiated_at)
values ('29122026-0149-4000-8000-000000000004','29122026-0146-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000101','finance','career','requested',
  'Synthetic handoff for transcript review.','29122026-0148-4000-8000-000000000012',
  '29122026-0146-4000-8000-000000000001','qa-ai147-handoff',timestamptz '2026-12-01 10:59:00+00')
on conflict(id) do nothing;
insert into public.conversation_entity_links(id,conversation_id,user_id,message_id,entity_type,entity_id,relation,created_at)
select ('29122026-0150-4000-8000-' || lpad(n::text,12,'0'))::uuid,
  '29122026-0146-4000-8000-000000000001','00000000-0000-0000-0000-000000000101',
  '29122026-0148-4000-8000-000000000013',entity_type,
  ('29122026-0149-4000-8000-' || lpad(n::text,12,'0'))::uuid,relation,
  timestamptz '2026-12-01 11:00:00+00'
from (values (1,'workflow_run','produced_by'),(2,'report','context'),(3,'evidence_reference','supports')) v(n,entity_type,relation)
on conflict(id) do nothing;
commit;
