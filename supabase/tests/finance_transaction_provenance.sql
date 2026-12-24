begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(12);

-- Synthetic fixtures exist only inside the rollback-only test transaction.
alter table public.app_users drop constraint app_users_email_check;
insert into auth.users(id, email) values
  ('00000000-0000-0000-0000-000000000246', 'synthetic-finance@example.invalid');
insert into public.app_users(id, email, is_allowed) values
  ('00000000-0000-0000-0000-000000000246', 'synthetic-finance@example.invalid', true);
insert into public.finance_accounts(id, user_id, institution_name, account_label, account_type, currency)
values ('10000000-0000-0000-0000-000000000246', '00000000-0000-0000-0000-000000000246',
  'Synthetic', 'Fixture', 'bank', 'GBP');
insert into public.source_objects(id, user_id, r2_key, sha256, size_bytes, mime_type,
  data_classification, source, captured_at)
values ('20000000-0000-0000-0000-000000000246', '00000000-0000-0000-0000-000000000246',
  'synthetic/finance-246', repeat('a', 64), 1, 'text/csv', 'sensitive', 'upload', now());
insert into public.finance_statements(id, user_id, account_id, source, source_object_id, sha256, mime_type)
values
  ('30000000-0000-0000-0000-000000000246', '00000000-0000-0000-0000-000000000246',
   '10000000-0000-0000-0000-000000000246', 'upload', '20000000-0000-0000-0000-000000000246', repeat('a',64), 'text/csv'),
  ('30000000-0000-0000-0000-000000000247', '00000000-0000-0000-0000-000000000246',
   '10000000-0000-0000-0000-000000000246', 'upload', '20000000-0000-0000-0000-000000000246', repeat('b',64), 'text/csv');

set local role service_role;
insert into public.finance_transactions(user_id, account_id, statement_id, external_id,
  transaction_date, description, amount, currency, balance_after, transaction_hash, provenance)
values ('00000000-0000-0000-0000-000000000246', '10000000-0000-0000-0000-000000000246',
  '30000000-0000-0000-0000-000000000246', 'synthetic-id', '2026-01-01', 'Synthetic',
  1, 'GBP', '0.00', repeat('c',64), '{"request_id":"original"}');
with inserted as (
  insert into public.finance_transactions(user_id, account_id, statement_id, external_id,
    transaction_date, description, amount, currency, balance_after, transaction_hash, provenance)
  values ('00000000-0000-0000-0000-000000000246', '10000000-0000-0000-0000-000000000246',
    '30000000-0000-0000-0000-000000000247', 'synthetic-id', '2026-01-01', 'Synthetic',
    1, 'GBP', '-99.99', repeat('c',64), '{"request_id":"later"}')
  on conflict (account_id, transaction_hash) do nothing returning id
) select is((select count(*) from inserted), 0::bigint, 'duplicate returns no inserted rows');
select throws_ok(
  $$insert into public.finance_transactions(user_id, account_id, statement_id, external_id,
    transaction_date, description, amount, currency, transaction_hash, provenance)
    values ('00000000-0000-0000-0000-000000000246', '10000000-0000-0000-0000-000000000246',
      '30000000-0000-0000-0000-000000000247', 'synthetic-id', '2026-01-01', 'Changed',
      2, 'GBP', repeat('d',64), '{}')
    on conflict (account_id, transaction_hash) do nothing$$,
  '23505', null, 'changed external ID evidence is not silently discarded');
reset role;
select is((select count(*) from public.finance_transactions
  where account_id = '10000000-0000-0000-0000-000000000246'), 1::bigint, 'one canonical transaction remains');
select is((select statement_id from public.finance_transactions
  where account_id = '10000000-0000-0000-0000-000000000246'),
  '30000000-0000-0000-0000-000000000246'::uuid, 'original statement remains');
select is((select provenance->>'request_id' from public.finance_transactions
  where account_id = '10000000-0000-0000-0000-000000000246'), 'original', 'original provenance remains');
select is((select balance_after::text from public.finance_transactions
  where account_id = '10000000-0000-0000-0000-000000000246'), '0.00', 'duplicate preserves original zero balance');
set local role service_role;
insert into public.finance_transactions(user_id, account_id, statement_id, external_id,
  transaction_date, description, amount, currency, balance_after, transaction_hash, provenance)
values
  ('00000000-0000-0000-0000-000000000246', '10000000-0000-0000-0000-000000000246',
   '30000000-0000-0000-0000-000000000246', 'synthetic-negative', '2026-01-02', 'Synthetic',
   -2, 'GBP', '-1234567890123.45', repeat('e',64), '{}'),
  ('00000000-0000-0000-0000-000000000246', '10000000-0000-0000-0000-000000000246',
   '30000000-0000-0000-0000-000000000246', 'synthetic-absent', '2026-01-03', 'Synthetic',
   1, 'GBP', null, repeat('f',64), '{}');
select is((select balance_after::text from public.finance_transactions
  where account_id = '10000000-0000-0000-0000-000000000246' and external_id = 'synthetic-negative'),
  '-1234567890123.45', 'negative running balance retains exact decimal precision');
select is((select balance_after from public.finance_transactions
  where account_id = '10000000-0000-0000-0000-000000000246' and external_id = 'synthetic-absent'),
  null::numeric, 'missing running balance remains null');
reset role;
select ok(not has_table_privilege('authenticated', 'public.finance_transactions', 'INSERT'),
  'browser cannot insert transactions directly');
set local role service_role;
insert into public.finance_transactions(user_id,account_id,statement_id,external_id,
  transaction_date,description,amount,currency,settlement_status,transaction_hash)
select user_id,account_id,statement_id,'pending-then-settled',transaction_date,description,
  4.50,currency,state,repeat(digit,64)
from public.finance_transactions cross join (values ('pending','1'),('settled','2')) phases(state,digit)
where account_id='10000000-0000-0000-0000-000000000246' and external_id='synthetic-id';
select is((select sum(amount) from public.finance_transactions
 where account_id='10000000-0000-0000-0000-000000000246' and external_id='pending-then-settled'
 and settlement_status='settled'),4.50::numeric,'settlement counts once without erasing pending evidence');
select is((select count(*) from public.finance_transactions
 where account_id='10000000-0000-0000-0000-000000000246' and external_id='pending-then-settled'),2::bigint,
 'both lifecycle observations retain provenance');
select throws_ok($$insert into public.finance_transactions(user_id,account_id,statement_id,external_id,
 transaction_date,description,amount,currency,settlement_status,transaction_hash)
 select user_id,account_id,statement_id,external_id,transaction_date,description,amount+1,currency,settlement_status,repeat('3',64)
 from public.finance_transactions where account_id='10000000-0000-0000-0000-000000000246'
 and external_id='pending-then-settled' and settlement_status='settled'$$,
 '23505',null,'a conflicting second settlement is rejected');
reset role;
select * from finish();
rollback;
