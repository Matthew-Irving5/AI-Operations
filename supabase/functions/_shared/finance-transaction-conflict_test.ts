import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import { storeFinanceTransactions } from "./finance-transactions.ts";

Deno.test("transaction store exposes only a safe conflict outcome for unique violations", async () => {
  const client = createClient("https://example.invalid", "synthetic-key", {
    auth: { persistSession: false },
    global: {
      fetch: () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              code: "23505",
              message: "synthetic private database detail",
              details: "synthetic private identifier",
            }),
            { status: 409, headers: { "content-type": "application/json" } },
          ),
        ),
    },
  });
  const result = await storeFinanceTransactions(client, []);
  assertEquals(result.failure, {
    code: "finance_transaction_conflict",
    status: 409,
  });
  assertEquals(result.data, null);
  assertEquals(result.error, null);
});

Deno.test("other transaction store failures retain their existing outcome", async () => {
  const client = createClient("https://example.invalid", "synthetic-key", {
    auth: { persistSession: false },
    global: {
      fetch: () =>
        Promise.resolve(
          new Response(
            JSON.stringify({ code: "XX000", message: "synthetic failure" }),
            { status: 500, headers: { "content-type": "application/json" } },
          ),
        ),
    },
  });
  const result = await storeFinanceTransactions(client, []);
  assertEquals(result.failure, null);
  assertEquals(result.error?.code, "XX000");
  assertEquals(result.data, null);
});
