begin;
select plan(79);

insert into public.apple_bridge_devices(id, user_id, label, token_hash, token_prefix)
values ('00000000-0000-4000-8000-000000000301',
  '00000000-0000-0000-0000-000000000101', 'Five-source adapter fixture',
  repeat('3', 64), 'fixture');

select ok(not exists(
  select 1 from pg_class where relnamespace='public'::regnamespace
    and relname in ('mobile_reminder_items','mobile_calendar_event_items',
      'mobile_health_sample_items','mobile_health_sample_normalizations',
      'mobile_location_observation_items','mobile_screen_time_activity_items')
    and not relrowsecurity
), 'Every typed mobile adapter table has RLS enabled');
select ok(not exists(
  select 1
  from unnest(array[
    'public.mobile_reminder_items', 'public.mobile_calendar_event_items',
    'public.mobile_health_sample_items', 'public.mobile_health_sample_normalizations',
    'public.mobile_location_observation_items', 'public.mobile_screen_time_activity_items'
  ]) as typed_table(name)
  where has_table_privilege('authenticated', typed_table.name, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
), 'Browser sessions cannot mutate typed mobile state');

create temp table mobile_side_effect_baseline as
select (select count(*) from public.workflow_runs) workflows,
  (select count(*) from public.actions) actions,
  (select count(*) from public.notifications) notifications;

select is(public.ingest_mobile_snapshot(
  repeat('3', 64), 1,
  '30000000-0000-4000-8000-000000000001',
  '30000000-0000-4000-8000-000000000002',
  'ios-shortcut', '1.0.0', '2026-08-20T12:00:00+01:00', repeat('4', 64),
  '[
    {"source":"reminders","requested":true,"captured":true,"captured_at":"2026-08-20T12:00:00+01:00","record_count":1,"error":null},
    {"source":"calendar","requested":true,"captured":true,"captured_at":"2026-08-20T12:00:00+01:00","record_count":1,"error":null},
    {"source":"health","requested":true,"captured":true,"captured_at":"2026-08-20T12:00:00+01:00","record_count":1,"error":null},
    {"source":"location","requested":true,"captured":true,"captured_at":"2026-08-20T12:00:00+01:00","record_count":1,"error":null},
    {"source":"screen_time","requested":true,"captured":true,"captured_at":"2026-08-20T12:00:00+01:00","record_count":1,"error":null}
  ]'::jsonb,
  '[
    {"record_id":"31000000-0000-4000-8000-000000000001","source":"reminders","kind":"reminder","external_id":null,"source_created_at":null,"source_modified_at":null,"canonical_hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","payload":{"contract_version":2,"list":"Household & Personal","title":"Synthetic reminder","notes":"Fixture","priority":"High","is_completed":false,"is_flagged":true,"due_at":"","completion_at":"","url":"","has_subtasks":false},"raw_record":{"source":"reminders","kind":"reminder","payload":{"contract_version":2,"list":"Household & Personal"}},"ingest_status":"accepted","reject_reason":null},
    {"record_id":"31000000-0000-4000-8000-000000000002","source":"calendar","kind":"calendar_event","external_id":null,"source_created_at":null,"source_modified_at":null,"canonical_hash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","payload":{"title":"Synthetic event","start_at":"2026-08-20T13:00:00+01:00","end_at":"2026-08-20T14:00:00+01:00","all_day":false,"calendar":"Personal","location":"","notes":"Fixture","url":""},"raw_record":{"fixture":"calendar"},"ingest_status":"accepted","reject_reason":null},
    {"record_id":"31000000-0000-4000-8000-000000000003","source":"health","kind":"health_sample","external_id":null,"source_created_at":null,"source_modified_at":null,"canonical_hash":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","payload":{"type":"Steps","value":"1234","unit":"count","start_at":"2026-08-20T00:00:00+01:00","end_at":"2026-08-20T12:00:00+01:00","duration":"12 hours","source_name":"Synthetic iPhone","name":"Steps"},"raw_record":{"fixture":"health"},"ingest_status":"accepted","reject_reason":null},
    {"record_id":"31000000-0000-4000-8000-000000000004","source":"location","kind":"location_observation","external_id":null,"source_created_at":null,"source_modified_at":null,"canonical_hash":"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd","payload":{"latitude":54.9783,"longitude":-1.6178,"altitude":42,"name":"Synthetic place","street":"","city":"Newcastle","state":"","postcode":"","region":"England"},"raw_record":{"fixture":"location"},"ingest_status":"accepted","reject_reason":null},
    {"record_id":"31000000-0000-4000-8000-000000000005","source":"screen_time","kind":"app_website_activity","external_id":null,"source_created_at":null,"source_modified_at":null,"canonical_hash":"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee","payload":{"raw_text":"Synthetic Screen Time item: 12 minutes"},"raw_record":{"fixture":"screen_time"},"ingest_status":"accepted","reject_reason":null}
  ]'::jsonb
)->>'status', 'accepted', 'The raw five-source snapshot is accepted before adaptation');

select is(public.adapt_mobile_snapshot(repeat('3', 64),
  '30000000-0000-4000-8000-000000000001')->>'status', 'complete',
  'All five deterministic adapters complete');
select is((select count(*)::text from public.mobile_record_adaptations
  where user_id='00000000-0000-0000-0000-000000000101' and status='adapted'), '5',
  'All five raw records receive adapted provenance');
select is((select count(*) from public.mobile_reminder_items), 1::bigint,
  'reminders:v2 creates one typed reminder');
select ok((select due_at is null and completion_at is null from public.mobile_reminder_items),
  'reminders:v2 preserves the enabled list and normalises empty dates to null');
select is((select list_name from public.mobile_reminder_items), 'Household & Personal',
  'Typed Reminder state retains the selected source list');
select is((select count(*) from public.mobile_calendar_event_items), 1::bigint,
  'calendar:v1 creates one typed event');
select ok((select start_at='2026-08-20T13:00:00+01:00'::timestamptz
  and end_at='2026-08-20T14:00:00+01:00'::timestamptz from public.mobile_calendar_event_items),
  'calendar:v1 parses offset-aware event timestamps');
select is((select count(*) from public.mobile_health_sample_items), 1::bigint,
  'health:v1 creates one typed health sample');
select is((select reported_value from public.mobile_health_sample_items), '"1234"'::jsonb,
  'health:v1 preserves the reported value representation exactly');
select ok((select normalized_value=1234 and normalized_unit='count' and status='normalized'
  from public.mobile_health_sample_normalizations),
  'health:v1 applies only an explicit type-and-unit normalisation');
select is(public.promote_mobile_health_snapshot(repeat('3', 64),
  '30000000-0000-4000-8000-000000000001')->>'status', 'processed',
  'Authenticated mobile Health records are promoted into the canonical domain');
select is((select count(*) from public.health_imports where source='apple_health'), 1::bigint,
  'Mobile snapshot creates one processed Apple Health import');
select is((select count(*) from public.health_samples where source='apple_health'), 1::bigint,
  'Only normalized mobile measurements become canonical Health samples');
  select ok(exists(
    select 1 from public.health_samples s
    join public.mobile_health_sample_items h on h.id::text = s.external_id
    join public.mobile_ingestion_records r on r.id = h.raw_record_id
    join public.mobile_snapshots snap on snap.id = r.snapshot_internal_id
    where s.source = 'apple_health'
      and s.provenance->>'mobile_health_sample_id' = h.id::text
      and s.provenance->>'mobile_snapshot_id' = snap.snapshot_id::text
      and r.record_id = '31000000-0000-4000-8000-000000000003'
      and r.canonical_hash = repeat('c', 64)
      and snap.captured_at = '2026-08-20T12:00:00+01:00'::timestamptz
      and s.user_id = r.user_id and r.user_id = snap.user_id
  ), 'Canonical Health retains the immutable raw record and snapshot capture provenance');
select is((select metrics->>'steps' from public.health_daily_summaries
  where summary_date='2026-08-20'), '1234.000000',
  'Promotion calculates the affected London-date summary deterministically');
select is((select state from public.data_freshness where source='apple_health'),
  case when '2026-08-20T12:00:00+01:00'::timestamptz >= now() - interval '36 hours'
    then 'fresh' else 'stale' end,
  'Apple Health collection freshness follows capture time');
select is(public.promote_mobile_health_snapshot(repeat('3', 64),
  '30000000-0000-4000-8000-000000000001')->>'promoted', '0',
  'Canonical Health promotion is idempotent');
select is(public.promote_mobile_health_snapshot(repeat('8', 64),
  '30000000-0000-4000-8000-000000000001')->>'code', 'snapshot_unknown',
  'A different device token cannot promote another device snapshot');

insert into public.mobile_ingestion_records(snapshot_internal_id, user_id, record_id, source, kind,
  canonical_hash, payload, raw_record, ingest_status)
select id, user_id, '31000000-0000-4000-8000-000000000006', 'health', 'health_sample',
  repeat('9', 64),
  '{"type":"Active Calories","value":"250.5","unit":"kcal","start_at":"2026-08-20T08:00:00+01:00","end_at":"2026-08-20T12:00:00+01:00","duration":"4 hours","source_name":"Synthetic iPhone","name":"Active Calories"}'::jsonb,
  '{"fixture":"active calories"}'::jsonb, 'accepted'
from public.mobile_snapshots
where snapshot_id='30000000-0000-4000-8000-000000000001';
insert into public.mobile_health_sample_items(user_id, raw_record_id, adapter_version,
  reported_type, reported_value, reported_unit, start_at, end_at, reported_duration,
  source_name, sample_name)
select user_id, id, 'v1', payload->>'type', payload->'value', payload->>'unit',
  (payload->>'start_at')::timestamptz, (payload->>'end_at')::timestamptz,
  payload->>'duration', payload->>'source_name', payload->>'name'
from public.mobile_ingestion_records
where record_id='31000000-0000-4000-8000-000000000006';
insert into public.mobile_health_sample_normalizations(user_id, health_sample_id,
  normalizer_version, status)
select user_id, id, 'v1', 'deferred_unknown_type'
from public.mobile_health_sample_items
where raw_record_id=(select id from public.mobile_ingestion_records
  where record_id='31000000-0000-4000-8000-000000000006');
select is((select canonical_metric from public.mobile_health_sample_normalizations
  where health_sample_id=(select id from public.mobile_health_sample_items
    where raw_record_id=(select id from public.mobile_ingestion_records
      where record_id='31000000-0000-4000-8000-000000000006'))),
  'active_energy', 'Apple Active Calories maps to the canonical active-energy metric');
select ok((select normalized_value=250.5 and normalized_unit='kcal' and status='normalized'
  from public.mobile_health_sample_normalizations
  where health_sample_id=(select id from public.mobile_health_sample_items
    where raw_record_id=(select id from public.mobile_ingestion_records
      where record_id='31000000-0000-4000-8000-000000000006'))),
  'Apple Active Calories preserves kcal values during normalization');
select is((select count(*) from public.mobile_location_observation_items), 1::bigint,
  'location:v1 creates one typed observation');
select ok((select latitude=54.9783 and longitude=-1.6178 and altitude=42
  from public.mobile_location_observation_items),
  'location:v1 preserves reported coordinates and altitude');
select ok(not exists(select 1 from information_schema.columns
  where table_schema='public' and table_name='mobile_location_observation_items'
    and column_name like '%accuracy%'), 'location:v1 does not invent GPS accuracy');
select is((select count(*) from public.mobile_screen_time_activity_items), 1::bigint,
  'screen_time:v1 creates one lossless text item');
select is((select raw_text from public.mobile_screen_time_activity_items),
  'Synthetic Screen Time item: 12 minutes',
  'screen_time:v1 preserves the Shortcuts text without interpretation');
select is((select count(*) from public.mobile_record_adaptations
  where (adapter_name='reminders' and adapter_version='v2')
    or (adapter_name in ('calendar','health','location','screen_time') and adapter_version='v1')),
  5::bigint, 'Adapter provenance records every required name and version');
select is((select payload->>'title' from public.mobile_ingestion_records
  where record_id='31000000-0000-4000-8000-000000000001'), 'Synthetic reminder',
  'Adaptation does not mutate the immutable raw payload');
select is(public.adapt_mobile_snapshot(repeat('3', 64),
  '30000000-0000-4000-8000-000000000001')->>'duplicate', '5',
  'Reprocessing the same adapter versions is idempotent');
select is((select count(*) from public.mobile_reminder_items)
  +(select count(*) from public.mobile_calendar_event_items)
  +(select count(*) from public.mobile_health_sample_items)
  +(select count(*) from public.mobile_location_observation_items)
  +(select count(*) from public.mobile_screen_time_activity_items), 6::bigint,
  'Idempotent reprocessing creates no duplicate typed rows beyond the alias fixture');

select is(public.mobile_typed_deduplication_key(
  'native-1', '2026-08-20T12:00:00+01:00'::timestamptz, repeat('a', 64)),
  public.mobile_typed_deduplication_key(
    'native-1', '2026-08-20T11:00:00Z'::timestamptz, repeat('b', 64)),
  'Native identity plus the same native modification time deduplicates regardless of content hash');
select isnt(public.mobile_typed_deduplication_key(
  'native-1', '2026-08-20T11:00:00Z'::timestamptz, repeat('a', 64)),
  public.mobile_typed_deduplication_key(
    'native-1', '2026-08-21T11:00:00Z'::timestamptz, repeat('a', 64)),
  'A genuinely newer native modification creates a new typed version');
select is(public.mobile_typed_deduplication_key(null, null, repeat('a', 64)),
  'content:' || repeat('a', 64),
  'Records without native identity use canonical content hash as the cross-snapshot fallback');

select is(public.ingest_mobile_snapshot(
  repeat('3', 64), 1,
  '30000000-0000-4000-8000-000000000021',
  '30000000-0000-4000-8000-000000000022',
  'ios-shortcut', '1.0.0', '2026-08-21T12:00:00+01:00', repeat('6', 64),
  '[
    {"source":"reminders","requested":true,"captured":true,"captured_at":"2026-08-21T12:00:00+01:00","record_count":1,"error":null},
    {"source":"calendar","requested":true,"captured":true,"captured_at":"2026-08-21T12:00:00+01:00","record_count":1,"error":null},
    {"source":"health","requested":true,"captured":true,"captured_at":"2026-08-21T12:00:00+01:00","record_count":1,"error":null},
    {"source":"location","requested":true,"captured":true,"captured_at":"2026-08-21T12:00:00+01:00","record_count":1,"error":null},
    {"source":"screen_time","requested":true,"captured":true,"captured_at":"2026-08-21T12:00:00+01:00","record_count":1,"error":null}
  ]'::jsonb,
  '[
    {"record_id":"32000000-0000-4000-8000-000000000001","source":"reminders","kind":"reminder","external_id":null,"source_created_at":null,"source_modified_at":null,"canonical_hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","payload":{"contract_version":2,"list":"Household & Personal","title":"Synthetic reminder","notes":"Fixture","priority":"High","is_completed":false,"is_flagged":true,"due_at":"","completion_at":"","url":"","has_subtasks":false},"raw_record":{"source":"reminders","kind":"reminder","payload":{"contract_version":2,"list":"Household & Personal"}},"ingest_status":"accepted","reject_reason":null},
    {"record_id":"32000000-0000-4000-8000-000000000002","source":"calendar","kind":"calendar_event","external_id":null,"source_created_at":null,"source_modified_at":null,"canonical_hash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","payload":{"title":"Synthetic event","start_at":"2026-08-20T13:00:00+01:00","end_at":"2026-08-20T14:00:00+01:00","all_day":false,"calendar":"Personal","location":"","notes":"Fixture","url":""},"raw_record":{"fixture":"duplicate calendar"},"ingest_status":"accepted","reject_reason":null},
    {"record_id":"32000000-0000-4000-8000-000000000003","source":"health","kind":"health_sample","external_id":null,"source_created_at":null,"source_modified_at":null,"canonical_hash":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","payload":{"type":"Steps","value":"1234","unit":"count","start_at":"2026-08-20T00:00:00+01:00","end_at":"2026-08-20T12:00:00+01:00","duration":"12 hours","source_name":"Synthetic iPhone","name":"Steps"},"raw_record":{"fixture":"duplicate health"},"ingest_status":"accepted","reject_reason":null},
    {"record_id":"32000000-0000-4000-8000-000000000004","source":"location","kind":"location_observation","external_id":null,"source_created_at":null,"source_modified_at":null,"canonical_hash":"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd","payload":{"latitude":54.9783,"longitude":-1.6178,"altitude":42,"name":"Synthetic place","street":"","city":"Newcastle","state":"","postcode":"","region":"England"},"raw_record":{"fixture":"duplicate location"},"ingest_status":"accepted","reject_reason":null},
    {"record_id":"32000000-0000-4000-8000-000000000005","source":"screen_time","kind":"app_website_activity","external_id":null,"source_created_at":null,"source_modified_at":null,"canonical_hash":"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee","payload":{"raw_text":"Synthetic Screen Time item: 12 minutes"},"raw_record":{"fixture":"duplicate screen time"},"ingest_status":"accepted","reject_reason":null}
  ]'::jsonb
)->>'status', 'accepted', 'A later snapshot still preserves equivalent records in immutable raw storage');
select is(public.adapt_mobile_snapshot(repeat('3', 64),
  '30000000-0000-4000-8000-000000000021')->>'duplicate', '5',
  'Equivalent records in a later snapshot are deduplicated across all five adapters');
select is((select count(*) from public.mobile_record_adaptations
  where record_internal_id in (select id from public.mobile_ingestion_records
    where snapshot_internal_id=(select id from public.mobile_snapshots
      where snapshot_id='30000000-0000-4000-8000-000000000021')) and status='duplicate'),
  5::bigint, 'Cross-snapshot duplicates retain provenance to canonical typed rows');
  select is(public.promote_mobile_health_snapshot(repeat('3', 64),
    '30000000-0000-4000-8000-000000000021')->>'promoted', '0',
    'Promoting a duplicate Health capture does not create another observation');
  select is((select count(*) from public.health_samples where source='apple_health'), 1::bigint,
    'Cross-snapshot Health replay retains one canonical observation');
select is((select count(*) from public.mobile_reminder_items)
  +(select count(*) from public.mobile_calendar_event_items)
  +(select count(*) from public.mobile_health_sample_items)
  +(select count(*) from public.mobile_location_observation_items)
  +(select count(*) from public.mobile_screen_time_activity_items), 6::bigint,
  'Cross-snapshot deduplication creates no repeated typed state beyond the alias fixture');
select is((select count(*) from public.mobile_ingestion_records
  where snapshot_internal_id in (select id from public.mobile_snapshots
    where snapshot_id in ('30000000-0000-4000-8000-000000000001',
      '30000000-0000-4000-8000-000000000021'))), 11::bigint,
  'Cross-snapshot deduplication never deletes raw receipts');

select is(public.ingest_mobile_snapshot(
  repeat('3', 64), 1,
  '30000000-0000-4000-8000-000000000031',
  '30000000-0000-4000-8000-000000000032',
  'ios-shortcut', '1.0.0', now(), repeat('7', 64),
  '[{"source":"location","requested":true,"captured":true,"captured_at":null,"record_count":1,"error":null}]'::jsonb,
  '[{"record_id":"33000000-0000-4000-8000-000000000001","source":"location","kind":"location_observation","external_id":null,"source_created_at":null,"source_modified_at":null,"canonical_hash":"1111111111111111111111111111111111111111111111111111111111111111","payload":{"latitude":" 54.9783 ","longitude":"-1.6178","altitude":"42.5","name":"Synthetic string coordinates","street":"","city":"Newcastle","state":"","postcode":"","region":"England"},"raw_record":{"fixture":"string coordinates"},"ingest_status":"accepted","reject_reason":null}]'::jsonb
)->>'status', 'accepted', 'String coordinate compatibility remains inside the typed adapter boundary');
select is(public.adapt_mobile_snapshot(repeat('3', 64),
  '30000000-0000-4000-8000-000000000031')->>'status', 'complete',
  'Location accepts deterministic decimal strings from iOS Shortcuts');
select ok((select latitude=54.9783 and longitude=-1.6178 and altitude=42.5
  from public.mobile_location_observation_items
  where raw_record_id=(select id from public.mobile_ingestion_records
    where record_id='33000000-0000-4000-8000-000000000001')),
  'Location decimal strings are normalized to numeric typed columns');
select throws_ok($$select public.mobile_shortcut_numeric(
  '{"latitude":"not-a-coordinate"}'::jsonb, 'latitude')$$,
  'P0001', 'invalid_location_v1_payload',
  'Location compatibility rejects arbitrary non-numeric strings');
select throws_ok($$select public.mobile_shortcut_numeric(
  '{"latitude":null}'::jsonb, 'latitude')$$,
  'P0001', 'invalid_location_v1_payload',
  'Location compatibility rejects null rather than coercing it');
select is((select count(*) from public.workflow_runs),
  (select workflows from mobile_side_effect_baseline), 'Adaptation creates no workflow');
select is((select count(*) from public.actions),
  (select actions from mobile_side_effect_baseline), 'Adaptation creates no action');
select is((select count(*) from public.notifications),
  (select notifications from mobile_side_effect_baseline), 'Adaptation creates no notification');

select is(public.ingest_mobile_snapshot(
  repeat('3', 64), 1,
  '30000000-0000-4000-8000-000000000011',
  '30000000-0000-4000-8000-000000000012',
  'ios-shortcut', '1.0.0', now(), repeat('5', 64),
  '[{"source":"reminders","requested":true,"captured":true,"captured_at":null,"record_count":1,"error":null}]'::jsonb,
  '[{"record_id":"31000000-0000-4000-8000-000000000011","source":"reminders","kind":"reminder","external_id":null,"source_created_at":null,"source_modified_at":null,"canonical_hash":"ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff","payload":{"contract_version":2,"list":"Household & Personal","title":"Private synthetic title","notes":"Private synthetic notes","priority":"High","is_completed":"No","is_flagged":"Yes","due_at":"","completion_at":"","url":"https://example.invalid/private","has_subtasks":"No"},"raw_record":{"source":"reminders","kind":"reminder","payload":{"contract_version":2,"list":"Household & Personal"}},"ingest_status":"accepted","reject_reason":null}]'::jsonb
)->>'status', 'accepted', 'A generically valid raw record remains accepted before typed validation');
select is(public.adapt_mobile_snapshot(repeat('3', 64),
  '30000000-0000-4000-8000-000000000011')->>'status', 'partial',
  'A malformed source payload produces a partial adapter result');
select is(jsonb_array_length((public.adapt_mobile_snapshot(repeat('3', 64),
  '30000000-0000-4000-8000-000000000011')->'rejections'->0->'issues')), 3,
  'Reminder rejection reports every mismatched boolean field in one response');
select ok((public.adapt_mobile_snapshot(repeat('3', 64),
  '30000000-0000-4000-8000-000000000011')->'rejections'->0->'issues') @>
  '[{"path":"is_completed","expected":"boolean","received_type":"string","received":"No"}]'::jsonb,
  'Reminder rejection includes the safe received boolean representation');
select ok((public.adapt_mobile_snapshot(repeat('3', 64),
  '30000000-0000-4000-8000-000000000011')->'rejections'->0->'issues') @>
  '[{"path":"is_flagged","expected":"boolean","received_type":"string","received":"Yes"},{"path":"has_subtasks","expected":"boolean","received_type":"string","received":"No"}]'::jsonb,
  'Reminder rejection identifies all remaining boolean mismatches');
select ok((public.adapt_mobile_snapshot(repeat('3', 64),
  '30000000-0000-4000-8000-000000000011')->'rejections'->0->'issues')::text
  !~ '(Private synthetic title|Private synthetic notes|example[.]invalid)',
  'Reminder diagnostics never expose title, notes, or URL contents');
select ok(public.mobile_adapter_validation_issues(
  'reminders:v2', 'invalid_reminders_v2_payload',
  '{"title":"Synthetic","notes":"","priority":"None","is_completed":false,"is_flagged":false,"due_at":"No Date","completion_at":"","url":"","has_subtasks":false}'::jsonb
) @> '[{"path":"due_at","expected":"empty string or offset-aware ISO-8601 timestamp","received_type":"string"}]'::jsonb,
  'Reminder diagnostics reveal invalid date format without revealing its value');
select ok(public.mobile_adapter_validation_issues(
  'reminders:v2', 'invalid_reminders_v2_payload',
  '{"title":"Synthetic","notes":"","priority":"None","is_completed":false,"is_flagged":false,"due_at":"No Date","completion_at":"","url":"","has_subtasks":false}'::jsonb
)::text !~ 'No Date', 'Reminder diagnostics redact invalid date contents');
select is((select count(*) from public.mobile_record_adaptations
  where record_internal_id=(select id from public.mobile_ingestion_records
    where record_id='31000000-0000-4000-8000-000000000011') and status='rejected'),
  1::bigint, 'Malformed typed payload receives rejected adapter provenance');
select is((select count(*) from public.mobile_ingestion_records
  where record_id='31000000-0000-4000-8000-000000000011'), 1::bigint,
  'A typed adapter rejection retains the immutable raw record');
select is((select count(*) from public.mobile_reminder_items
  where raw_record_id=(select id from public.mobile_ingestion_records
    where record_id='31000000-0000-4000-8000-000000000011')), 0::bigint,
  'A rejected adapter creates no invalid typed reminder');
select ok((pg_get_functiondef('public.adapt_mobile_snapshot(text,uuid)'::regprocedure)
  || pg_get_functiondef('public.adapt_mobile_record_v1(uuid)'::regprocedure))
  !~ '(workflow_runs|notifications|actions|ai_calls|http|net[.])',
  'The snapshot adapter function contains no execution or external-side-effect path');

-- Model a transient adapter failure after immutable raw persistence. The first
-- attempt's rejection is synthetic; retry must reuse this raw row and recover.
insert into public.mobile_ingestion_records(snapshot_internal_id, user_id, record_id,
  source, kind, canonical_hash, payload, raw_record, ingest_status)
select id, user_id, '31000000-0000-4000-8000-000000000007', 'calendar', 'calendar_event',
  repeat('0', 64),
  '{"title":"Synthetic retry event","start_at":"2026-08-20T15:00:00+01:00","end_at":"2026-08-20T16:00:00+01:00","all_day":false,"calendar":"Synthetic","location":"","notes":"","url":""}'::jsonb,
  '{"fixture":"seeded transient adapter failure"}'::jsonb, 'accepted'
from public.mobile_snapshots
where snapshot_id='30000000-0000-4000-8000-000000000001';
insert into public.mobile_record_adaptations(record_internal_id, user_id, adapter_name,
  adapter_version, status, error)
select id, user_id, 'calendar', 'v1', 'rejected', 'synthetic_transient_adapter_failure'
from public.mobile_ingestion_records
where record_id='31000000-0000-4000-8000-000000000007';
select is((select count(*) from public.mobile_record_adaptations
  where record_internal_id=(select id from public.mobile_ingestion_records
    where record_id='31000000-0000-4000-8000-000000000007') and status='rejected'),
  1::bigint, 'The seeded transient state records one rejected adaptation');
-- Preserve complete rows, including provenance correlation and raw identity,
-- across a mixed successful/rejected snapshot replay.
create temporary table ai79_success_before as
select to_jsonb(r) as raw_record, to_jsonb(a) as adaptation, to_jsonb(c) as canonical
from public.mobile_ingestion_records r
join public.mobile_record_adaptations a on a.record_internal_id = r.id
join public.mobile_calendar_event_items c on c.id = a.derived_row_id
where r.record_id = '31000000-0000-4000-8000-000000000002'
  and a.adapter_name = 'calendar' and a.adapter_version = 'v1' and a.status = 'adapted';
create temporary table ai79_raw_before as
select to_jsonb(r) as raw_record, to_jsonb(s) as snapshot
from public.mobile_ingestion_records r
join public.mobile_snapshots s on s.id = r.snapshot_internal_id
where r.record_id = '31000000-0000-4000-8000-000000000007';
select is(public.adapt_mobile_snapshot(repeat('3', 64),
  '30000000-0000-4000-8000-000000000001')->>'adapted', '1',
  'Retry adapts the previously rejected record from the same raw snapshot');
select is((select count(*) from public.mobile_ingestion_records
  where record_id='31000000-0000-4000-8000-000000000007'), 1::bigint,
  'Retry preserves exactly one immutable raw record');
select is((select count(*) from public.mobile_calendar_event_items
  where raw_record_id=(select id from public.mobile_ingestion_records
    where record_id='31000000-0000-4000-8000-000000000007')), 1::bigint,
  'Retry creates exactly one canonical calendar row');
select is((select count(*) from public.mobile_record_adaptations
  where record_internal_id=(select id from public.mobile_ingestion_records
    where record_id='31000000-0000-4000-8000-000000000007')
    and adapter_name='calendar' and adapter_version='v1' and status='adapted'
    and derived_row_id is not null and error is null), 1::bigint,
  'Successful retry replaces the rejected attempt with one canonical provenance row');
select is(public.adapt_mobile_snapshot(repeat('3', 64),
  '30000000-0000-4000-8000-000000000001')->>'adapted', '0',
  'Replaying a successful retry performs no additional adaptation');
select is((select count(*) from public.mobile_calendar_event_items
  where raw_record_id=(select id from public.mobile_ingestion_records
    where record_id='31000000-0000-4000-8000-000000000007'))
  +(select count(*) from public.mobile_record_adaptations
    where record_internal_id=(select id from public.mobile_ingestion_records
      where record_id='31000000-0000-4000-8000-000000000007')
      and adapter_name='calendar' and adapter_version='v1'), 2::bigint,
  'Successful retry replay leaves one canonical row and one provenance row');

select ok((select count(*) from ai79_success_before) = 1 and exists(
  select 1 from ai79_success_before b
  join public.mobile_ingestion_records r on to_jsonb(r) = b.raw_record
  join public.mobile_record_adaptations a on a.record_internal_id = r.id
    and to_jsonb(a) = b.adaptation
  join public.mobile_calendar_event_items c on c.id = a.derived_row_id
    and to_jsonb(c) = b.canonical
), 'Mixed replay preserves the successful raw record, correlation and canonical row');
select ok((select count(*) from ai79_raw_before) = 1 and exists(
  select 1 from ai79_raw_before b
  join public.mobile_ingestion_records r on to_jsonb(r) = b.raw_record
  join public.mobile_snapshots s on s.id = r.snapshot_internal_id
    and to_jsonb(s) = b.snapshot
), 'Recovered record retains its immutable raw and snapshot identity');

-- Unknown Health metrics remain raw evidence and never become canonical samples.
select public.ingest_mobile_snapshot(
  repeat('3', 64), 1,
  '30000000-0000-4000-8000-000000000041',
  '30000000-0000-4000-8000-000000000042',
  'ios-shortcut', '1.0.0', '2026-08-22T12:00:00+01:00', repeat('8', 64),
  '[{"source":"health","requested":true,"captured":true,"captured_at":"2026-08-22T12:00:00+01:00","record_count":1,"error":null}]'::jsonb,
  '[{"record_id":"34000000-0000-4000-8000-000000000001","source":"health","kind":"health_sample","external_id":null,"source_created_at":null,"source_modified_at":null,"canonical_hash":"8888888888888888888888888888888888888888888888888888888888888888","payload":{"type":"Unsupported metric","value":"12","unit":"count","start_at":"2026-08-22T10:00:00+01:00","end_at":"2026-08-22T11:00:00+01:00","duration":"1 hour","source_name":"Synthetic","name":"Unsupported metric"},"raw_record":{"fixture":"unsupported metric"},"ingest_status":"accepted","reject_reason":null}]'::jsonb
);
select public.adapt_mobile_snapshot(repeat('3', 64), '30000000-0000-4000-8000-000000000041');
select is((select count(*) from public.mobile_ingestion_records
  where record_id='34000000-0000-4000-8000-000000000001'), 1::bigint,
  'Unsupported Health metric retains its raw receipt');
select is((select n.status from public.mobile_health_sample_normalizations n
  join public.mobile_health_sample_items h on h.id=n.health_sample_id
  join public.mobile_ingestion_records r on r.id=h.raw_record_id
  where r.record_id='34000000-0000-4000-8000-000000000001'), 'deferred_unknown_type',
  'Unsupported Health metric has an observable normalization outcome');
select is(public.promote_mobile_health_snapshot(repeat('3', 64),
  '30000000-0000-4000-8000-000000000041')->>'promoted', '0',
  'Unsupported Health metric cannot be promoted');
select is((select count(*) from public.health_samples s
  join public.mobile_health_sample_items h on h.id::text=s.external_id
  join public.mobile_ingestion_records r on r.id=h.raw_record_id
  where r.record_id='34000000-0000-4000-8000-000000000001'), 0::bigint,
  'Unsupported Health metric creates no canonical observation');

select is(public.adapt_mobile_snapshot(null, '30000000-0000-4000-8000-000000000001')->>'code',
  'device_token_unknown', 'Missing device token cannot adapt a snapshot');
select is(public.promote_mobile_health_snapshot(null, '30000000-0000-4000-8000-000000000001')->>'code',
  'snapshot_unknown', 'Missing device token cannot promote a snapshot');
update public.apple_bridge_devices set revoked_at=now()
where id='00000000-0000-4000-8000-000000000301';
select is(public.adapt_mobile_snapshot(repeat('3', 64), '30000000-0000-4000-8000-000000000001')->>'code',
  'device_token_unknown', 'Revoked device cannot adapt a snapshot');
select is(public.promote_mobile_health_snapshot(repeat('3', 64), '30000000-0000-4000-8000-000000000001')->>'code',
  'snapshot_unknown', 'Revoked device cannot promote a snapshot');

select * from finish();
rollback;
