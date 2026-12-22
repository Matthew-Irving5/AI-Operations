import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import { storeFinanceTransactions } from "./finance-transactions.ts";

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
