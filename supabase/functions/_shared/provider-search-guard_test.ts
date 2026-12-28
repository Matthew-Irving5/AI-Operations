import { strict as assert } from "node:assert";
import { containsProviderSearch } from "./provider-search-guard.ts";

Deno.test("detects search output on completed and failed provider responses", () => {
  for (const status of ["completed", "failed", "incomplete"]) {
    assert.equal(
      containsProviderSearch({ status, output: [{ type: "web_search_call" }] }),
      true,
    );
    assert.equal(
      containsProviderSearch({ status, output: [{ type: "message" }] }),
      false,
    );
  }
  assert.equal(containsProviderSearch({ output: [null, {}] }), false);
});
