-- Read only the signed-in operator's current recurring cap.
create function public.current_recurring_cap()
returns table (budget_month date, hard_cap text, currency text)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or public.is_allowed_aal2() is not true then
    raise exception 'fresh_mfa_required' using errcode = '42501';
  end if;
  return query
    select b.month, b.recurring_hard_cap::text, b.currency::text
    from public.monthly_budgets b
    where b.user_id = auth.uid()
      and b.month = pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'Europe/London')::date;
end;
$$;

revoke all on function public.current_recurring_cap() from public, anon, service_role;
grant execute on function public.current_recurring_cap() to authenticated;

