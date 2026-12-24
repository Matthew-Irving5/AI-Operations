import { parseMoneyToMinorUnits } from "./finance-contract.ts";

type ImportContext = {
  accountId: string;
  currency: string;
  openingBalance?: string;
  closingBalance?: string;
};
type IndexedStatement = {
  account_id: string | null;
  currency: string | null;
  opening_balance: string | null;
  closing_balance: string | null;
  status: string;
};

function sameBalance(saved: string | null, supplied: string | undefined) {
  if (saved === null || supplied === undefined) {
    return saved === null && supplied === undefined;
  }
  const minor = parseMoneyToMinorUnits(saved);
  return minor !== null && minor === parseMoneyToMinorUnits(supplied);
}

export function classifyStatementReplay(
  saved: IndexedStatement,
  context: ImportContext,
) {
  if (
    saved.account_id !== context.accountId ||
    saved.currency !== context.currency ||
    !sameBalance(saved.opening_balance, context.openingBalance) ||
    !sameBalance(saved.closing_balance, context.closingBalance)
  ) {
    return "finance_statement_context_conflict";
  }
  return saved.status === "parsed"
    ? "finance_statement_replay"
    : "finance_statement_incomplete";
}

export function correctionEvidence(
  userId: string,
  statementId: string,
  reason:
    | "finance_statement_context_conflict"
    | "finance_statement_incomplete"
    | "finance_transaction_conflict",
) {
  return {
    user_id: userId,
    actor_type: "user",
    action_type: "finance_statement_reconciliation_required",
    target_type: "finance_statement",
    target_id: statementId,
    aal: "aal2",
    result: "blocked",
    redacted_after: { reason },
  };
}
