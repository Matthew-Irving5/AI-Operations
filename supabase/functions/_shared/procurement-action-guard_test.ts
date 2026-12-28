import { strict as assert } from "node:assert";
import { allowsWebhookActions } from "./procurement-action-guard.ts";

Deno.test("procurement rejects executable actions even when a trace allows them", () => {
  assert.equal(
    allowsWebhookActions("procurement-on-demand-research", [], []),
    true,
  );
  for (
    const type of ["purchase", "payment", "checkout", "review_prompt_promotion"]
  ) {
    assert.equal(
      allowsWebhookActions("procurement-on-demand-research", [{ type }], [
        type,
      ]),
      false,
    );
  }
  assert.equal(
    allowsWebhookActions("systems-weekly-quality-platform", [{
      type: "review_prompt_promotion",
    }], ["review_prompt_promotion"]),
    true,
  );
  assert.equal(
    allowsWebhookActions("other", [{ type: "purchase" }], []),
    false,
  );
});
