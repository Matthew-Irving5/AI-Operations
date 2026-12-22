begin;
select plan(6);

-- AI-231 covers the successful owner insert. Exercise the same two-column
-- write as /api/auth/mfa/verify, without requesting SELECT on the result.
create temp table prior_events as select id from public.mfa_reauthentication_events;
select set_config('test.owner', (select id::text from public.app_users where is_allowed), true);
select set_config('test.other', '00000000-0000-4000-8000-000000000237', true);

set local role anon;
select throws_ok(
  $$insert into public.mfa_reauthentication_events(user_id, method)
    values (current_setting('test.owner')::uuid, 'totp')$$,
  '42501', 'permission denied for table mfa_reauthentication_events',
  'anonymous callers lack insert privileges');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object(
  'sub', current_setting('test.owner'), 'aal', 'aal1')::text, true);
select throws_ok(
  $$insert into public.mfa_reauthentication_events(user_id, method)
    values (current_setting('test.owner')::uuid, 'totp')$$,
  '42501', 'new row violates row-level security policy for table "mfa_reauthentication_events"',
  'owner without AAL2 cannot record reauthentication');

select set_config('request.jwt.claims', json_build_object(
  'sub', current_setting('test.other'), 'aal', 'aal2')::text, true);
select throws_ok(
  $$insert into public.mfa_reauthentication_events(user_id, method)
    values (current_setting('test.owner')::uuid, 'totp')$$,
  '42501', 'new row violates row-level security policy for table "mfa_reauthentication_events"',
  'another AAL2 caller cannot record owner proof');
select throws_ok(
  $$insert into public.mfa_reauthentication_events(user_id, method)
    values (current_setting('test.other')::uuid, 'totp')$$,
  '42501', 'new row violates row-level security policy for table "mfa_reauthentication_events"',
  'matching identity alone cannot replace allowlist membership');

select set_config('request.jwt.claims', json_build_object(
  'sub', current_setting('test.owner'), 'aal', 'aal2')::text, true);
select throws_ok(
  $$insert into public.mfa_reauthentication_events(user_id, method)
    values (current_setting('test.other')::uuid, 'totp')$$,
  '42501', 'new row violates row-level security policy for table "mfa_reauthentication_events"',
  'the allowed AAL2 owner cannot record proof for another identity');

reset role;
select is_empty(
  $$select id from public.mfa_reauthentication_events except select id from prior_events$$,
  'rejected writes leave no additional reauthentication evidence');
select * from finish();
rollback;
