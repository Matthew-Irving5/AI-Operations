begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(5);
select set_config('ai120.owner',(select id::text from public.app_users where is_allowed limit 1),true);
set local role service_role;
insert into public.finance_close_periods(user_id,period_start,period_end,close_kind,readiness)
values(current_setting('ai120.owner')::uuid,'2040-01-01','2040-01-31','monthly','pending');
update public.finance_close_periods set readiness='ready',reconciled=true
where user_id=current_setting('ai120.owner')::uuid and period_start='2040-01-01';
select is((select readiness from public.finance_close_periods where user_id=current_setting('ai120.owner')::uuid
  and period_start='2040-01-01'),'ready','draft readiness updates remain supported');
update public.finance_close_periods set readiness='closed'
where user_id=current_setting('ai120.owner')::uuid and period_start='2040-01-01';
select is((select count(*) from public.finance_close_periods where user_id=current_setting('ai120.owner')::uuid
  and readiness='closed' and period_start<='2040-02-10' and period_end>='2040-01-31'),1::bigint,
  'an overlap on the final day is detected');
select throws_ok($$insert into public.finance_close_periods(user_id,period_start,period_end,close_kind,readiness)
  values(current_setting('ai120.owner')::uuid,'2040-01-01','2040-01-31','monthly','blocked')
  on conflict(user_id,period_start,period_end,close_kind) do update set readiness=excluded.readiness$$,
  'P0001','append_only_contract_history','late import cannot overwrite closed period');
reset role;
select throws_ok($$delete from public.finance_close_periods where user_id=current_setting('ai120.owner')::uuid
  and period_start='2040-01-01'$$,'P0001','append_only_contract_history','closed evidence cannot be deleted');
select ok((select readiness='closed' and reconciled from public.finance_close_periods where
  user_id=current_setting('ai120.owner')::uuid and period_start='2040-01-01'),'prior close preserved');
select * from finish();
rollback;
