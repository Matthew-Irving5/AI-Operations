begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(6);

alter table public.app_users drop constraint app_users_email_check;
insert into auth.users(id, email) values
  ('00000000-0000-0000-0000-000000000251', 'synthetic-owner@example.invalid'),
  ('00000000-0000-0000-0000-000000000252', 'synthetic-other@example.invalid');
insert into public.app_users(id, email, is_allowed) values
  ('00000000-0000-0000-0000-000000000251', 'synthetic-owner@example.invalid', true),
  ('00000000-0000-0000-0000-000000000252', 'synthetic-other@example.invalid', true);
insert into public.finance_accounts(id, user_id, institution_name, account_label, account_type, currency, active)
values
  ('10000000-0000-0000-0000-000000000251', '00000000-0000-0000-0000-000000000251',
    'Synthetic', 'Owner', 'bank', 'GBP', true),
  ('10000000-0000-0000-0000-000000000252', '00000000-0000-0000-0000-000000000252',
    'Synthetic', 'Other', 'bank', 'USD', false);

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000251","role":"authenticated","aal":"aal2"}', true);
select is((select count(*) from public.finance_accounts
  where id = '10000000-0000-0000-0000-000000000251'), 1::bigint, 'AAL2 owner reads own account');
select is((select count(*) from public.finance_accounts
  where id = '10000000-0000-0000-0000-000000000252'), 0::bigint, 'other account is hidden');
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000251","role":"authenticated","aal":"aal1"}', true);
select is((select count(*) from public.finance_accounts
  where id = '10000000-0000-0000-0000-000000000251'), 0::bigint, 'AAL1 cannot read own account');
reset role;
set local role service_role;
select is((select count(*) from public.finance_accounts
  where id = '10000000-0000-0000-0000-000000000252'
    and user_id = '00000000-0000-0000-0000-000000000251'), 0::bigint,
  'service lookup with owner filter rejects another account');
select is((select currency::text from public.finance_accounts
  where id = '10000000-0000-0000-0000-000000000251'
    and user_id = '00000000-0000-0000-0000-000000000251'), 'GBP', 'owner currency is available for comparison');
select is((select active from public.finance_accounts
  where id = '10000000-0000-0000-0000-000000000252'
    and user_id = '00000000-0000-0000-0000-000000000252'), false, 'inactive state is available for validation');
reset role;
select * from finish();
rollback;
