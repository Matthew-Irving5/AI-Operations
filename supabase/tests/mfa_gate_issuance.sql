begin;
select plan(8);

-- Use the local seed owner. All fixture changes and gates roll back.
select set_config('test.owner', (select id::text from public.app_users where is_allowed), true);
delete from public.mfa_reauthentication_events where user_id = current_setting('test.owner')::uuid;
create temp table existing_gates as select id from public.mfa_action_gates;
create temp table issued (action_key text primary key, gate_id uuid unique not null);
grant insert on issued to authenticated;

set local role anon;
select throws_ok($$select public.create_mfa_action_gate('schedule_update')$$,
  '42501', 'permission denied for function create_mfa_action_gate', 'anonymous cannot issue gates');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', current_setting('test.owner'), 'aal', 'aal2')::text, true);
select throws_ok($$select public.create_mfa_action_gate('schedule_update')$$,
  'fresh_mfa_required', 'AAL2 without reauthentication is insufficient');

reset role;
insert into public.mfa_reauthentication_events(user_id, verified_at, method)
values (current_setting('test.owner')::uuid, now() - interval '61 seconds', 'totp');
set local role authenticated;
select throws_ok($$select public.create_mfa_action_gate('schedule_update')$$,
  'fresh_mfa_required', 'proof older than one minute is denied');

insert into public.mfa_reauthentication_events(user_id, method)
values (current_setting('test.owner')::uuid, 'totp');
select throws_ok($$select public.create_mfa_action_gate('unsupported_action')$$,
  'invalid_mfa_action', 'fresh proof cannot authorise unknown actions');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000231","aal":"aal2"}', true);
select throws_ok($$select public.create_mfa_action_gate('schedule_update')$$,
  'fresh_mfa_required', 'another identity cannot use owner proof');

select set_config('request.jwt.claims', json_build_object('sub', current_setting('test.owner'), 'aal', 'aal1')::text, true);
select throws_ok($$select public.create_mfa_action_gate('schedule_update')$$,
  'fresh_mfa_required', 'AAL1 cannot use recent owner proof');

reset role;
select is_empty($$select id from public.mfa_action_gates except select id from existing_gates$$,
  'denials leave no additional gates');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', current_setting('test.owner'), 'aal', 'aal2')::text, true);
insert into issued
select action_key, public.create_mfa_action_gate(action_key)
from unnest(array[
  'apple_bridge_create', 'apple_bridge_revoke', 'gmail_test_notification',
  'connection_revoke', 'connection_scope_change', 'worker_device_register',
  'worker_device_revoke', 'digital_scan_create', 'finance_configure',
  'finance_import', 'github_sync', 'schedule_update'
]) as actions(action_key);

reset role;
select is((
  select count(*) from issued i
  join public.mfa_action_gates g on g.id = i.gate_id and g.action_key = i.action_key
  where g.user_id = current_setting('test.owner')::uuid
    and g.consumed_at is null and g.expires_at = now() + interval '2 minutes'
), 12::bigint, 'each supported action returns a distinct unused expiring owner gate');
select * from finish();
rollback;
