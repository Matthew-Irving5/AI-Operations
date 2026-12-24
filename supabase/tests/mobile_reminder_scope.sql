begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(15);

alter table public.app_users drop constraint app_users_email_check;
insert into auth.users(id, email)
values ('00000000-0000-4000-8000-000000000780', 'synthetic-scope@example.invalid');
insert into public.app_users(id, email, is_allowed)
values ('00000000-0000-4000-8000-000000000780', 'synthetic-scope@example.invalid', true);

insert into public.apple_bridge_devices(id, user_id, label, token_hash, token_prefix, enabled_lists)
values ('00000000-0000-4000-8000-000000000781',
  '00000000-0000-4000-8000-000000000780', 'Synthetic scope fixture',
  repeat('7',64), 'fixture', array['Household & Personal']);

create function pg_temp.reminder_ingest(p_token text, p_version integer, p_payload jsonb,
  p_hash text default repeat('8',64), p_raw_payload jsonb default null)
returns jsonb language sql as $$
  select public.ingest_mobile_snapshot(p_token, p_version,
    '00000000-0000-4000-8000-000000000782',
    '00000000-0000-4000-8000-000000000783',
    'ios-shortcut', '1.0', '2026-08-20T12:00:00Z', p_hash,
    '[{"source":"reminders","requested":true,"captured":true,"captured_at":null,"record_count":1,"error":null}]'::jsonb,
    jsonb_build_array(jsonb_build_object(
      'record_id','00000000-0000-4000-8000-000000000784',
      'source','reminders','kind','reminder','canonical_hash',repeat('9',64),
      'payload',p_payload,'ingest_status','accepted',
      'raw_record',jsonb_build_object('source','reminders','kind','reminder',
        'payload',coalesce(p_raw_payload,p_payload)))));
$$;

select is(pg_temp.reminder_ingest(repeat('7',64),2,'{}')->>'code',
  'invalid_envelope','Unsupported transport version rejected');
select is(pg_temp.reminder_ingest(repeat('6',64),1,'{}')->>'code',
  'device_token_unknown','Unknown token rejected');
select is(pg_temp.reminder_ingest(repeat('7',64),1,'{"contract_version":1}')->>'code',
  'reminder_v2_required','Unscoped v1 Reminder rejected');
select is(pg_temp.reminder_ingest(repeat('7',64),1,'{"contract_version":2}')->>'code',
  'reminder_v2_required','Missing list rejected');
select is(pg_temp.reminder_ingest(repeat('7',64),1,'{"contract_version":2,"list":"AI Actions"}')->>'code',
  'reminder_list_not_enabled','Non-enabled list rejected');
select is(pg_temp.reminder_ingest(repeat('7',64),1,'{"contract_version":2,"list":"Household & Personal"}',
  repeat('8',64),'{"contract_version":2,"list":"AI Actions"}')->>'code',
  'reminder_v2_required','Raw and normalized scope must agree');
select is((select count(*) from public.mobile_snapshots where snapshot_id =
  '00000000-0000-4000-8000-000000000782'),0::bigint,'Rejected requests create no snapshot');

create temp table scope_payload as select '{"contract_version":2,"list":"Household & Personal",
  "title":"Synthetic","notes":"","priority":"none","is_completed":false,"is_flagged":false,
  "due_at":"","completion_at":"","url":"","has_subtasks":false}'::jsonb as payload;
select is(pg_temp.reminder_ingest(repeat('7',64),1,(select payload from scope_payload))->>'status',
  'accepted','Enabled scoped Reminder accepted');
select is(pg_temp.reminder_ingest(repeat('7',64),1,(select payload from scope_payload))->>'replay',
  'true','Same request is replayed');
select is(pg_temp.reminder_ingest(repeat('7',64),1,(select payload from scope_payload),repeat('a',64))->>'code',
  'request_id_payload_mismatch','Changed request hash rejected');
select is(public.adapt_mobile_snapshot(repeat('7',64),
  '00000000-0000-4000-8000-000000000782')->>'status','complete','Scoped Reminder adapted');
select is(public.adapt_mobile_snapshot(repeat('7',64),
  '00000000-0000-4000-8000-000000000782')->>'duplicate','1','Adapter replay is a no-op');
select is((select count(*) from public.mobile_reminder_items where user_id =
  '00000000-0000-4000-8000-000000000780' and list_name='Household & Personal'
  and title='Synthetic'),1::bigint,'One canonical Reminder retained');
select ok(not has_function_privilege('anon',
  'public.mobile_reminder_scope_code(jsonb,text[])','EXECUTE'),
  'Anonymous callers cannot invoke the scope helper directly');
select ok(not has_table_privilege('authenticated','public.mobile_reminder_items','INSERT'),
  'Browser sessions cannot insert canonical Reminders');
select * from finish();
rollback;
