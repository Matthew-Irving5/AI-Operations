begin;
select plan(54);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000',
  '00000000-0000-0000-0000-000000000101', 'authenticated', 'authenticated',
  'matthewirving99@gmail.com', crypt('synthetic-only', gen_salt('bf')), now(),
  '{}'::jsonb, '{}'::jsonb, now(), now()) on conflict (id) do nothing;
insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000',
  '00000000-0000-0000-0000-000000000102', 'authenticated', 'authenticated',
  'synthetic-secondary@example.invalid', crypt('synthetic-only', gen_salt('bf')), now(),
  '{}'::jsonb, '{}'::jsonb, now(), now()) on conflict (id) do nothing;
insert into public.app_users(id, email, is_allowed)
values ('00000000-0000-0000-0000-000000000101', 'matthewirving99@gmail.com', true)
on conflict (id) do update set is_allowed = true;
-- The production constraint intentionally permits only the locked account. This
-- transaction-local relaxation creates a second synthetic owner solely to prove
-- that one-time action gates cannot cross users; rollback restores the constraint.
alter table public.app_users drop constraint app_users_email_check;
insert into public.app_users(id, email, is_allowed)
values ('00000000-0000-0000-0000-000000000102', 'synthetic-secondary@example.invalid', true)
on conflict (id) do update set is_allowed = true;

select ok(exists(
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'data_freshness'
    and column_name = 'stale_reason'
), 'freshness stores a safe stale/error reason');
select ok(exists(
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'data_freshness'
    and column_name = 'last_verification_evidence'
), 'freshness stores redacted verification evidence');
select ok(exists(
  select 1 from pg_proc where proname = 'record_source_freshness'
), 'freshness updates use a database contract');
select ok(exists(
  select 1 from pg_trigger where tgname = 'mobile_snapshot_source_freshness'
), 'mobile source manifests update per-source freshness');
select ok(exists(
  select 1 from pg_trigger where tgname = 'apple_bridge_receipt_freshness'
), 'legacy Apple bridge receipts update freshness');
select ok(exists(
  select 1 from pg_constraint where conname = 'connections_google_role_scope_check'
), 'Google connections enforce role-specific approved scopes');
select ok(exists(
  select 1 from pg_constraint where conname = 'apple_bridge_devices_enabled_lists_check'
), 'Apple bridge lists are restricted to the exact approved allowlist');
select ok((select relrowsecurity from pg_class where relname = 'google_sync_requests' and relnamespace = 'public'::regnamespace),
  'manual Google sync requests have RLS');
select ok(not has_table_privilege('authenticated', 'public.google_sync_requests', 'INSERT'),
  'manual Google sync idempotency rows are not directly writable by the browser');
select ok(has_table_privilege('service_role', 'public.google_sync_requests', 'INSERT'),
  'service role can claim manual Google sync requests');
select ok(has_table_privilege('service_role', 'public.google_sync_requests', 'UPDATE'),
  'service role can settle manual Google sync requests');
select ok(has_table_privilege('service_role', 'public.integration_cursors', 'UPDATE'),
  'service role can persist Google sync cursors');
select ok(has_table_privilege('service_role', 'public.google_messages', 'INSERT'),
  'service role can persist Gmail records');
select ok(has_table_privilege('service_role', 'public.calendar_events', 'INSERT'),
  'service role can persist Calendar records');
select ok(has_table_privilege('service_role', 'public.google_drive_files', 'INSERT'),
  'service role can persist Drive records');
select ok(not has_table_privilege('authenticated', 'public.connection_credentials', 'SELECT'),
  'encrypted Google credentials are never readable by the browser');
select ok(not has_table_privilege('authenticated', 'public.connection_credentials', 'DELETE'),
  'encrypted Google credentials cannot be deleted by the browser');
select ok(has_table_privilege('service_role', 'public.connection_credentials', 'DELETE'),
  'service role can delete encrypted credentials during provider revocation');

select throws_ok($$
  insert into public.connections(user_id, provider, account_label, account_role, environment, scopes)
  values ('00000000-0000-0000-0000-000000000101', 'google', 'Synthetic invalid', 'personal_data_source', 'production', '{}')
$$, 'new row for relation "connections" violates check constraint "connections_google_role_scope_check"',
  'a Google connection cannot omit an approved scope');
select throws_ok($$
  insert into public.connections(user_id, provider, account_label, account_role, environment, scopes)
  values ('00000000-0000-0000-0000-000000000101', 'google', 'Synthetic duplicate', 'personal_data_source', 'production', array[
    'openid', 'email',
    'https://www.googleapis.com/auth/drive.file',
    'https://www.googleapis.com/auth/calendar.readonly',
    'https://www.googleapis.com/auth/calendar.readonly',
    'https://www.googleapis.com/auth/tasks'
  ])
$$, 'new row for relation "connections" violates check constraint "connections_google_role_scope_check"',
  'a Google connection cannot contain duplicate or omitted scopes');

select lives_ok($$
  select public.record_source_freshness(
    '00000000-0000-0000-0000-000000000101', 'google_gmail', now(), now(),
    interval '24 hours', 'fresh', null,
    '{"provider_status":200,"persisted_count":0}'::jsonb
  )
$$, 'freshness contract accepts redacted evidence');
select is((select state from public.data_freshness where user_id = '00000000-0000-0000-0000-000000000101' and source = 'google_gmail'),
  'fresh', 'Google dataset freshness is independently addressable');
select is((select last_verification_evidence->>'provider_status' from public.data_freshness where user_id = '00000000-0000-0000-0000-000000000101' and source = 'google_gmail'),
  '200', 'freshness evidence retains only safe provider status data');

insert into public.apple_bridge_devices(id, user_id, label, token_hash, token_prefix)
values ('40000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000101',
  'Synthetic source permissions bridge', repeat('c', 64), 'synthetic');
insert into public.mobile_snapshots(
  id, device_id, user_id, snapshot_id, request_id, schema_version,
  client_type, client_version, captured_at, request_hash, status,
  received_count, accepted_count, rejected_count, deferred_count, response_payload
) values (
  '41000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000101',
  '42000000-0000-4000-8000-000000000001',
  '43000000-0000-4000-8000-000000000001', 1, 'ios-shortcut', '1.0.0', now(),
  repeat('d', 64), 'accepted', 0, 0, 0, 0, '{"status":"accepted"}'::jsonb
);
insert into public.mobile_snapshot_sources(
  snapshot_internal_id, user_id, source, client_requested, client_captured,
  client_captured_at, client_record_count, client_error,
  server_received_count, server_accepted_count, server_rejected_count
) values (
  '41000000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000101', 'location', true, true, now(), 0,
  null, 0, 0, 0
);
select is((select state from public.data_freshness where user_id = '00000000-0000-0000-0000-000000000101' and source = 'apple_location'),
  'fresh', 'a successfully persisted mobile source records fresh state');
select is((select last_verification_evidence->>'transport' from public.data_freshness where user_id = '00000000-0000-0000-0000-000000000101' and source = 'apple_location'),
  'mobile_snapshot', 'Apple freshness evidence identifies the persisted transport');
insert into public.mobile_snapshot_sources(
  snapshot_internal_id, user_id, source, client_requested, client_captured,
  client_captured_at, client_record_count, client_error,
  server_received_count, server_accepted_count, server_rejected_count
) values (
  '41000000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000101', 'screen_time', true, true, now(), 1,
  null, 0, 0, 0
);
select is((select state from public.data_freshness where user_id = '00000000-0000-0000-0000-000000000101' and source = 'apple_screen_time'),
  'error', 'inconsistent mobile counts cannot report fresh state');
select ok(not has_function_privilege('authenticated', 'public.record_source_freshness(uuid,text,timestamptz,timestamptz,interval,text,text,jsonb)', 'EXECUTE'),
  'authenticated sessions cannot write freshness directly');
select ok(exists(
  select 1 from pg_proc where proname = 'revoke_apple_bridge_device'
), 'Apple revoke uses a narrow transactional RPC');
select is(public.revoke_apple_bridge_device(
  '40000000-0000-4000-8000-000000000001',
  '50000000-0000-4000-8000-000000000001'
), '{"code":"fresh_mfa_required"}'::jsonb,
  'Apple revoke RPC rejects unauthenticated calls');
select ok(exists(
  select 1 from pg_proc where proname = 'update_google_source_selection'
), 'Google source selection uses a narrow transactional RPC');
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000101","role":"authenticated","aal":"aal2"}', true);
select is(public.update_google_source_selection(
  '60000000-0000-4000-8000-000000000001', '{}', '{}',
  '50000000-0000-4000-8000-000000000001'
), '{"code":"invalid_mfa_gate"}'::jsonb,
  'source selection rejects an invalid MFA gate');
insert into public.mfa_action_gates(id, user_id, action_key, expires_at, created_at)
values
  ('50000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000102', 'connection_scope_change', now() + interval '2 minutes', now()),
  ('50000000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000101', 'connection_scope_change', now() - interval '1 minute', now() - interval '2 minutes'),
  ('50000000-0000-4000-8000-000000000004', '00000000-0000-0000-0000-000000000101', 'connection_scope_change', now() + interval '2 minutes', now()),
  ('50000000-0000-4000-8000-000000000005', '00000000-0000-0000-0000-000000000101', 'apple_bridge_create', now() + interval '2 minutes', now()),
  ('50000000-0000-4000-8000-000000000006', '00000000-0000-0000-0000-000000000101', 'connection_scope_change', now() + interval '2 minutes', now());
insert into public.connections(id, user_id, provider, account_label, account_role, environment, status, sync_enabled, scopes)
values (
  '60000000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000101', 'google', 'matthewirving99@gmail.com', 'personal_data_source', 'production',
  'connected', true, array[
    'openid', 'email',
    'https://www.googleapis.com/auth/drive.file',
    'https://www.googleapis.com/auth/calendar.readonly',
    'https://www.googleapis.com/auth/calendar.events.owned',
    'https://www.googleapis.com/auth/tasks'
  ]
);
update public.mfa_action_gates
set consumed_at = now()
where id = '50000000-0000-4000-8000-000000000004';
select is(public.update_google_source_selection(
  '60000000-0000-4000-8000-000000000001', '{}', '{}',
  '50000000-0000-4000-8000-000000000002'
), '{"code":"mfa_gate_wrong_user"}'::jsonb,
  'source selection rejects a gate owned by another user');
select is(public.update_google_source_selection(
  '60000000-0000-4000-8000-000000000001', '{}', '{}',
  '50000000-0000-4000-8000-000000000003'
), '{"code":"mfa_gate_expired"}'::jsonb,
  'source selection rejects an expired gate');
select is(public.update_google_source_selection(
  '60000000-0000-4000-8000-000000000001', '{}', '{}',
  '50000000-0000-4000-8000-000000000004'
), '{"code":"mfa_gate_replayed"}'::jsonb,
  'source selection rejects a replayed gate');
select is(public.update_google_source_selection(
  '60000000-0000-4000-8000-000000000001', '{}', '{}',
  '50000000-0000-4000-8000-000000000005'
), '{"code":"mfa_gate_invalid_action"}'::jsonb,
  'source selection rejects a gate for another action');
insert into public.connections(id,user_id,provider,account_label,account_role,environment,status,sync_enabled,scopes)
values ('60000000-0000-4000-8000-000000000075','00000000-0000-0000-0000-000000000101',
 'google','synthetic-mailbox@example.invalid','ai_operations_mailbox_staging','staging','connected',true,
 array['openid','email','https://www.googleapis.com/auth/gmail.readonly','https://www.googleapis.com/auth/gmail.send']);
set local role authenticated;
select is(public.update_google_source_selection(
 '60000000-0000-4000-8000-000000000075','{}','{drive-file-1}','50000000-0000-4000-8000-000000000006'
)->>'code','connection_unavailable','mailbox role cannot select personal Drive metadata');
select is(public.update_google_source_selection(
 '60000000-0000-4000-8000-000000000001','{}','{../other}','50000000-0000-4000-8000-000000000006'
)->>'code','invalid_source_selection','direct calls reject invalid Drive identifiers');
reset role;
insert into public.google_drive_files(user_id,connection_id,drive_file_id,name,mime_type,selected)
values ('00000000-0000-0000-0000-000000000101','60000000-0000-4000-8000-000000000001','previous-file','Synthetic','text/plain',true);
select is((public.update_google_source_selection(
  '60000000-0000-4000-8000-000000000001', '{calendar@example.com}', '{drive-file-1}',
  '50000000-0000-4000-8000-000000000006'
)->>'status'), 'updated', 'source selection persists through the MFA RPC');
select is((select configuration->'selected_calendar_ids'->>0 from public.connections
  where id = '60000000-0000-4000-8000-000000000001'), 'calendar@example.com',
  'selected calendar IDs are persisted');
select is((select consumed_at is not null from public.mfa_action_gates
  where id = '50000000-0000-4000-8000-000000000006'), true,
  'source selection consumes its gate exactly once');

select ok(exists(select from public.google_drive_files where connection_id='60000000-0000-4000-8000-000000000001'
 and drive_file_id='previous-file' and not selected and deleted_at is null and name='Synthetic'),
 'deselection preserves the prior metadata and disables future imports');
select is(public.update_google_source_selection(
 '60000000-0000-4000-8000-000000000001','{}','{}','50000000-0000-4000-8000-000000000006'
)->>'code','mfa_gate_replayed','a retry cannot reuse the consumed gate');
insert into public.mfa_action_gates(id,user_id,action_key,expires_at,created_at)
values ('50000000-0000-4000-8000-000000000075','00000000-0000-0000-0000-000000000101',
 'connection_scope_change',now()+interval '2 minutes',now());
select is(public.update_google_source_selection(
 '60000000-0000-4000-8000-000000000001','{calendar@example.com}','{drive-file-1}','50000000-0000-4000-8000-000000000075'
)->>'status','updated','unchanged selection succeeds with a new valid gate');
select is((select count(*) from public.audit_events where target_id='60000000-0000-4000-8000-000000000001'
 and action_type='google_source_selection_changed'),1::bigint,'identical selection emits no duplicate change');
-- Exercise the actual database roles as well as JWT claims.
set local role anon;
select throws_ok(
  $$select public.update_google_source_selection('60000000-0000-4000-8000-000000000001', '{}', '{}', '50000000-0000-4000-8000-000000000006')$$,
  '42501', null, 'anonymous role cannot execute selection RPC');
reset role;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000101","role":"authenticated","aal":"aal1"}', true);
select is(public.update_google_source_selection(
  '60000000-0000-4000-8000-000000000001', '{}', '{}',
  '50000000-0000-4000-8000-000000000004'
), '{"code":"fresh_mfa_required"}'::jsonb, 'AAL1 cannot change selection');
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000102","role":"authenticated","aal":"aal2"}', true);
select is(public.update_google_source_selection(
  '60000000-0000-4000-8000-000000000001', '{}', '{}',
  '50000000-0000-4000-8000-000000000002'
), '{"code":"connection_unavailable"}'::jsonb, 'non-owner cannot change selection');
reset role;
select is((select configuration from public.connections
  where id = '60000000-0000-4000-8000-000000000001'),
  '{"selected_calendar_ids":["calendar@example.com"],"selected_drive_file_ids":["drive-file-1"]}'::jsonb,
  'denied requests preserve selection configuration');
select is((select consumed_at is null from public.mfa_action_gates
  where id = '50000000-0000-4000-8000-000000000002'), true,
  'non-owner denial does not consume the gate');
select ok(not has_function_privilege('anon',
  'public.update_google_source_selection(uuid,text[],text[],uuid)', 'EXECUTE'),
  'selection RPC is not executable by anonymous role');

-- Finance requests use the user-bound one-time gate as their elevation proof.
-- The resumed browser request may still carry an AAL1 JWT, so these tests
-- explicitly prove that gate consumption does not depend on the JWT AAL claim.
insert into public.mfa_action_gates(id, user_id, action_key, expires_at, created_at)
values
  ('50000000-0000-4000-8000-000000000007', '00000000-0000-0000-0000-000000000101',
    'finance_configure', now() + interval '2 minutes', now()),
  ('50000000-0000-4000-8000-000000000008', '00000000-0000-0000-0000-000000000101',
    'finance_import', now() + interval '2 minutes', now());
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000101","role":"authenticated","aal":"aal1"}', true);
select is(public.consume_mfa_action_gate(
  '50000000-0000-4000-8000-000000000007', 'finance_configure'), true,
  'Finance configuration gate is sufficient after inline MFA handoff at AAL1');
select is((select consumed_at is not null from public.mfa_action_gates
  where id = '50000000-0000-4000-8000-000000000007'), true,
  'Finance configuration gate is consumed exactly once');
select is(public.consume_mfa_action_gate(
  '50000000-0000-4000-8000-000000000008', 'finance_import'), true,
  'Finance import gate is sufficient after inline MFA handoff at AAL1');
select is(public.consume_mfa_action_gate(
  '50000000-0000-4000-8000-000000000008', 'finance_import'), false,
  'Finance import gate rejects replay');

select * from finish();
rollback;
