begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(7);

-- Use the seeded permitted operator. All budget changes roll back.
insert into public.monthly_budgets(user_id, month, recurring_target, recurring_hard_cap, currency)
values ('00000000-0000-0000-0000-000000000101', date_trunc('month', now() at time zone 'Europe/London')::date,
  5, 12.345678, 'USD')
on conflict (user_id, month) do update
  set recurring_target = excluded.recurring_target, recurring_hard_cap = excluded.recurring_hard_cap,
      currency = excluded.currency;

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000101","role":"authenticated","aal":"aal2"}', true);
select is((select hard_cap from public.current_recurring_cap()), '12.345678'::text,
  'owner reads exact cap without another owner’s value');
select is((select currency from public.current_recurring_cap()), 'USD', 'currency is preserved');
select is((select budget_month from public.current_recurring_cap()),
  date_trunc('month', now() at time zone 'Europe/London')::date, 'current London month is returned');
select throws_ok('select * from public.monthly_budgets', '42501', null,
  'authenticated cannot read budget table directly');
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000101","role":"authenticated","aal":"aal1"}', true);
select throws_ok('select * from public.current_recurring_cap()', '42501', 'fresh_mfa_required',
  'AAL1 cannot read the cap');
reset role;
set local role anon;
select throws_ok('select * from public.current_recurring_cap()', '42501', null,
  'anonymous cannot execute the read');
reset role;
delete from public.monthly_budgets where user_id = '00000000-0000-0000-0000-000000000101'
  and month = date_trunc('month', now() at time zone 'Europe/London')::date;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000101","role":"authenticated","aal":"aal2"}', true);
select is((select count(*) from public.current_recurring_cap()), 0::bigint,
  'missing owner budget returns no value');
reset role;
select * from finish();
rollback;
