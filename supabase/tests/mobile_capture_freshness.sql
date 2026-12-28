begin;
select plan(6);

insert into public.apple_bridge_devices(id, user_id, label, token_hash, token_prefix)
values ('00000000-0000-4000-8000-000000000371',
  '00000000-0000-0000-0000-000000000101', 'Synthetic freshness fixture',
  repeat('9', 64), 'fixture');

-- Capture timestamps deliberately differ from the envelope and receipt time.
create function pg_temp.ingest_health_fixture(n integer, captured timestamptz)
returns void language plpgsql as $$
declare
  snapshot uuid := ('39000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid;
  request uuid := ('39000000-0000-4000-8001-' || lpad(n::text,12,'0'))::uuid;
begin
  perform public.ingest_mobile_snapshot(
    repeat('9',64), 1, snapshot, request, 'ios-shortcut', '1.0.0',
    now(), repeat(n::text,64),
    jsonb_build_array(jsonb_build_object('source','health','requested',true,
      'captured',true,'captured_at',captured,'record_count',1,'error',null)),
    jsonb_build_array(jsonb_build_object(
      'record_id','synthetic-health-' || n, 'source','health','kind','health_sample',
      'external_id',null,'source_created_at',null,'source_modified_at',null,
      'canonical_hash',repeat(n::text,64),
      'payload',jsonb_build_object('type','Steps','value','1234','unit','count',
        'start_at',captured - interval '1 hour','end_at',captured,
        'duration','1 hour','source_name','Synthetic','name','Steps'),
      'raw_record',jsonb_build_object('fixture',n),'ingest_status','accepted','reject_reason',null))
  );
  perform public.adapt_mobile_snapshot(repeat('9',64), snapshot);
  perform public.promote_mobile_health_snapshot(repeat('9',64), snapshot);
end;
$$;

select pg_temp.ingest_health_fixture(1, now() - interval '72 hours');
select is((select state from public.data_freshness where source='apple_health'), 'stale',
  'A delayed capture is stale despite a successful recent upload');
select is((select last_source_at from public.data_freshness where source='apple_health'),
  now() - interval '72 hours', 'Source timestamp retains the health capture time');
select is((select last_success_at from public.data_freshness where source='apple_health'),
  now(), 'Successful sync records receipt time separately');

select pg_temp.ingest_health_fixture(2, now() - interval '2 hours');
select is((select state from public.data_freshness where source='apple_health'), 'fresh',
  'Recent capture is fresh');
select pg_temp.ingest_health_fixture(3, now() - interval '80 hours');
select is((select last_source_at from public.data_freshness where source='apple_health'),
  now() - interval '2 hours', 'A late historical upload cannot regress newer capture coverage');
select is((select state from public.data_freshness where source='apple_health'), 'fresh',
  'A late historical upload preserves newer fresh coverage');

select * from finish();
rollback;
