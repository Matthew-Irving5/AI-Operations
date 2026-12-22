begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(7);

alter table public.app_users drop constraint app_users_email_check;
insert into auth.users(id, email) values
  ('00000000-0000-0000-0000-000000000256', 'synthetic-cap-owner@example.invalid'),
  ('00000000-0000-0000-0000-000000000257', 'synthetic-cap-other@example.invalid');
insert into public.app_users(id, email, is_allowed) values
  ('00000000-0000-0000-0000-000000000256', 'synthetic-cap-owner@example.invalid', true),
  ('00000000-0000-0000-0000-000000000257', 'synthetic-cap-other@example.invalid', true);
insert into public.monthly_budgets(user_id, month, recurring_target, recurring_hard_cap, currency)
values
  ('00000000-0000-0000-0000-000000000256', date_trunc('month', now() at time zone 'Europe/London')::date, 5, 12.345678, 'USD'),
  ('00000000-0000-0000-0000-000000000257', date_trunc('month', now() at time zone 'Europe/London')::date, 5, 99, 'USD');

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000256","role":"authenticated","aal":"aal2"}', true);
select is((select hard_cap from public.current_recurring_cap()), 12.345678::numeric,
  'owner reads exact cap without another owner’s value');
select is((select currency from public.current_recurring_cap()), 'USD', 'currency is preserved');
select is((select budget_month from public.current_recurring_cap()),
  date_trunc('month', now() at time zone 'Europe/London')::date, 'current London month is returned');
select throws_ok('select * from public.monthly_budgets', '42501', null,
  'authenticated cannot read budget table directly');
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000256","role":"authenticated","aal":"aal1"}', true);
select throws_ok('select * from public.current_recurring_cap()', '42501', 'fresh_mfa_required',
  'AAL1 cannot read the cap');
reset role;
set local role anon;
select throws_ok('select * from public.current_recurring_cap()', '42501', null,
  'anonymous cannot execute the read');
reset role;
delete from public.monthly_budgets where user_id = '00000000-0000-0000-0000-000000000256';
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000256","role":"authenticated","aal":"aal2"}', true);
select is((select count(*) from public.current_recurring_cap()), 0::bigint,
  'missing owner budget returns no value');
reset role;
select * from finish();
rollback;
