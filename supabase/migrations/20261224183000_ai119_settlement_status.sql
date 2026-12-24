-- Earlier CSV imports supported only settled statement rows. Keep their hashes
-- unchanged. A pending observation may later settle under the same provider ID.
alter table public.finance_transactions
  add column settlement_status text not null default 'settled'
    check (settlement_status in ('pending','settled')),
  drop constraint finance_transactions_account_id_external_id_key,
  add constraint finance_transaction_observation_unique
    unique(account_id, external_id, settlement_status);
