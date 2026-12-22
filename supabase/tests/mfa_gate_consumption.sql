begin;
select plan(7);

-- Transaction-stable now() makes the exact expiry boundary deterministic.
select set_config('test.owner', (select id::text from public.app_users where is_allowed), true);
insert into public.mfa_action_gates (id, user_id, action_key, created_at, expires_at)
values
  ('00000000-0000-4000-8000-000000023401', current_setting('test.owner')::uuid,
    'finance_import', now(), now() + interval '2 minutes'),
  ('00000000-0000-4000-8000-000000023402', current_setting('test.owner')::uuid,
    'finance_import', now() - interval '2 minutes', now());

set local role anon;
select throws_ok($$select public.consume_mfa_action_gate(
  '00000000-0000-4000-8000-000000023401', 'finance_import')$$,
  '42501', 'permission denied for function consume_mfa_action_gate',
  'anonymous callers cannot execute gate consumption');

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-000000023403","role":"authenticated","aal":"aal2"}', true);
select is(public.consume_mfa_action_gate(
  '00000000-0000-4000-8000-000000023401', 'finance_import'), false,
  'another identity cannot consume even with AAL2');

select set_config('request.jwt.claims', json_build_object(
  'sub', current_setting('test.owner'), 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is(public.consume_mfa_action_gate(
  '00000000-0000-4000-8000-000000023401', 'finance_configure'), false,
  'a different allowlisted action cannot consume the gate');
select is(public.consume_mfa_action_gate(
  '00000000-0000-4000-8000-000000023402', 'finance_import'), false,
  'a gate expiring exactly now is no longer valid');

reset role;
select is((select count(*) from public.mfa_action_gates
  where id in ('00000000-0000-4000-8000-000000023401', '00000000-0000-4000-8000-000000023402')
    and consumed_at is null), 2::bigint, 'all rejected attempts leave both gates unused');

set local role authenticated;
select is(public.consume_mfa_action_gate(
  '00000000-0000-4000-8000-000000023401', 'finance_import'), true,
  'the matching owner can still use the fresh gate after rejected attempts');
select is(public.consume_mfa_action_gate(
  '00000000-0000-4000-8000-000000023401', 'finance_import'), false,
  'the same caller cannot repeat the successful handoff');

select * from finish();
rollback;
