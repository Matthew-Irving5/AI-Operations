-- Import readiness updates must never reopen or rewrite approved history.
create trigger protect_closed_finance_period
before update or delete on public.finance_close_periods
for each row when (old.readiness='closed')
execute function public.reject_contract_history_mutation();
