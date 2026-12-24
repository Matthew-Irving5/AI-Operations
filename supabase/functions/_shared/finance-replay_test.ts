import { strict as assert } from "node:assert";
import {
  classifyStatementReplay,
  correctionEvidence,
} from "./finance-replay.ts";
const saved = {
  account_id: "account",
  currency: "GBP",
  opening_balance: "100.00",
  closing_balance: null,
  status: "parsed",
};
const context = {
  accountId: "account",
  currency: "GBP",
  openingBalance: "100",
};
Deno.test("only a fully parsed statement can be replayed as imported", () => {
  assert.equal(
    classifyStatementReplay(saved, context),
    "finance_statement_replay",
  );
  for (const status of ["archived", "rejected", "unknown"]) {
    assert.equal(
      classifyStatementReplay({ ...saved, status }, context),
      "finance_statement_incomplete",
    );
  }
});
Deno.test("identical bytes cannot mask a change of account, currency or declared balances", () => {
  for (
    const patch of [
      { accountId: "other" },
      { currency: "USD" },
      { openingBalance: "100.01" },
      { closingBalance: "0" },
      { openingBalance: undefined },
    ]
  ) {
    assert.equal(
      classifyStatementReplay(saved, { ...context, ...patch }),
      "finance_statement_context_conflict",
    );
  }
  assert.equal(
    classifyStatementReplay(
      { ...saved, opening_balance: "99999999999999.99" },
      { ...context, openingBalance: "99999999999999.98" },
    ),
    "finance_statement_context_conflict",
  );
});
Deno.test("correction evidence names the original statement without source content", () => {
  assert.deepEqual(
    correctionEvidence("owner", "statement", "finance_transaction_conflict"),
    {
      user_id: "owner",
      actor_type: "user",
      action_type: "finance_statement_reconciliation_required",
      target_type: "finance_statement",
      target_id: "statement",
      aal: "aal2",
      result: "blocked",
      redacted_after: { reason: "finance_transaction_conflict" },
    },
  );
});
