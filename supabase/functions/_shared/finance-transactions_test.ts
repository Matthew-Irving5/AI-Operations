import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import { parseFinanceCsv } from "./finance-contract.ts";
import {
  financeTransactionIdentity,
  financeTransactionInsert,
  storeFinanceTransactions,
} from "./finance-transactions.ts";

Deno.test("overlapping finance imports preserve the original transaction", async () => {
  let requestUrl = "";
  let prefer = "";
  const client = createClient("https://example.invalid", "synthetic-key", {
    auth: { persistSession: false },
    global: {
      fetch: (input, init) => {
        requestUrl = String(input);
        prefer = new Headers(init?.headers).get("prefer") ?? "";
        return Promise.resolve(
          new Response('[{"id":"synthetic-id"}]', {
            status: 201,
            headers: { "content-type": "application/json" },
          }),
        );
      },
    },
  });
  const result = await storeFinanceTransactions(client, [{
    user_id: "synthetic-user",
    account_id: "synthetic-account",
    statement_id: "synthetic-statement",
    external_id: "synthetic-transaction",
    transaction_date: "2026-01-01",
    description: "Synthetic",
    amount: "1.00",
    balance_after: null,
    currency: "GBP",
    transaction_hash: "a".repeat(64),
    provenance: { source: "statement_csv", request_id: "synthetic-request" },
  }]);
  assertEquals(result.error, null);
  assertEquals(result.data?.length, 1);
  assertEquals(
    new URL(requestUrl).searchParams.get("on_conflict"),
    "account_id,transaction_hash",
  );
  assertEquals(prefer.includes("resolution=ignore-duplicates"), true);
});

Deno.test("import persists optional exact running balances through the transaction transport", async () => {
  const parsed = parseFinanceCsv(
    "id,date,description,amount,balance_after\n1,2026-01-01,First,1.01,0.00\n2,2026-01-02,Second,-2.00,-1234567890123.45\n3,2026-01-03,Third,1.00,",
  );
  if (!("rows" in parsed)) throw new Error(parsed.detail);
  let body = "";
  const client = createClient("https://example.invalid", "synthetic-key", {
    auth: { persistSession: false },
    global: {
      fetch: (_input, init) => {
        body = String(init?.body ?? "");
        return Promise.resolve(
          new Response('[{"id":"synthetic-id"}]', {
            status: 201,
            headers: { "content-type": "application/json" },
          }),
        );
      },
    },
  });
  const transactions = parsed.rows.map((row) =>
    financeTransactionInsert(row, {
      userId: "synthetic-user",
      accountId: "synthetic-account",
      statementId: "synthetic-statement",
      currency: "GBP",
      requestId: "synthetic-request",
      transactionHash: "a".repeat(64),
    })
  );
  const result = await storeFinanceTransactions(client, transactions);
  assertEquals(result.error, null);
  const posted = JSON.parse(body) as { balance_after: string | null }[];
  assertEquals(posted.map((row) => row.balance_after), [
    "0.00",
    "-1234567890123.45",
    null,
  ]);
});

Deno.test("pending and settled observations persist distinct identities without changing legacy hashes", () => {
  const parsed = parseFinanceCsv(
    "id,date,description,amount,status\nref,2026-01-01,Test,1.00,pending",
  );
  if (!("rows" in parsed)) throw new Error(parsed.detail);
  const row = parsed.rows[0]!;
  const settled = { ...row, status: "settled" as const };
  const legacy = ["ref", "2026-01-01", "Test", "1.00", "GBP"].join("\u0000");
  assertEquals(financeTransactionIdentity(settled, "GBP"), legacy);
  assertEquals(
    financeTransactionIdentity(row, "GBP"),
    legacy + "\u0000pending",
  );
  for (const observation of [row, settled]) {
    const inserted = financeTransactionInsert(observation, {
      accountId: "account",
      userId: "owner",
      statementId: "statement",
      currency: "GBP",
      requestId: "request",
      transactionHash: "a".repeat(64),
    });
    assertEquals(inserted.settlement_status, observation.status);
  }
});
