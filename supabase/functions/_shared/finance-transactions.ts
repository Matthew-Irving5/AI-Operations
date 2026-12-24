import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.0";
import type { FinanceRow } from "./finance-contract.ts";

export type FinanceTransactionInsert = {
  user_id: string;
  account_id: string;
  statement_id: string;
  external_id: string;
  transaction_date: string;
  description: string;
  amount: string;
  balance_after: string | null;
  currency: string;
  transaction_hash: string;
  settlement_status?: "pending" | "settled";
  provenance: { source: string; request_id: string };
};

// Preserve the settled digest of every legacy statement. Pending observations
// are a separate lifecycle event, even when all the other fields are identical.
export function financeTransactionIdentity(row: FinanceRow, currency: string) {
  const fields = [
    row.externalId,
    row.transactionDate,
    row.description,
    row.amount,
    currency,
  ];
  if (row.status === "pending") fields.push("pending");
  return fields.join("\u0000");
}

export function financeTransactionInsert(
  row: FinanceRow,
  context: {
    userId: string;
    accountId: string;
    statementId: string;
    currency: string;
    requestId: string;
    transactionHash: string;
  },
): FinanceTransactionInsert {
  return {
    user_id: context.userId,
    account_id: context.accountId,
    statement_id: context.statementId,
    external_id: row.externalId,
    transaction_date: row.transactionDate,
    description: row.description,
    amount: row.amount,
    balance_after: row.balanceAfter ?? null,
    currency: context.currency,
    transaction_hash: context.transactionHash,
    settlement_status: row.status ?? "settled",
    provenance: { source: "statement_csv", request_id: context.requestId },
  };
}

export async function storeFinanceTransactions(
  client: SupabaseClient,
  transactions: FinanceTransactionInsert[],
) {
  // Preserve the first statement and its provenance on overlapping imports.
  const result = await client.from("finance_transactions").upsert(
    transactions,
    {
      onConflict: "account_id,transaction_hash",
      ignoreDuplicates: true,
    },
  ).select("id");
  if (result.error?.code === "23505") {
    return {
      data: null,
      error: null,
      failure: { code: "finance_transaction_conflict", status: 409 } as const,
    };
  }
  return { ...result, failure: null };
}
