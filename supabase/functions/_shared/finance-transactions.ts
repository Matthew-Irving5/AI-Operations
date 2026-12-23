import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.0";

export type FinanceTransactionInsert = {
  user_id: string;
  account_id: string;
  statement_id: string;
  external_id: string;
  transaction_date: string;
  description: string;
  amount: string;
  currency: string;
  transaction_hash: string;
  provenance: { source: string; request_id: string };
};

export function storeFinanceTransactions(
  client: SupabaseClient,
  transactions: FinanceTransactionInsert[],
) {
  // Preserve the first statement and its provenance on overlapping imports.
  return client.from("finance_transactions").upsert(transactions, {
    onConflict: "account_id,transaction_hash",
    ignoreDuplicates: true,
  }).select("id");
}
