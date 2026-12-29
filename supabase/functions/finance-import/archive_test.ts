import { uploadSource } from "../_shared/archive-producer.ts";
import { strict as assert } from "node:assert";

const config = {
  project: "https://jqtssfrfocnibffdkqch.supabase.co",
  endpoint:
    "https://ai-operations-staging.ai-operations.workers.dev/api/internal/finance-archive",
  secret: "synthetic-only",
};
const input = {
  domain: "finance" as const,
  userId: "11111111-1111-4111-8111-111111111111",
  day: "2026-12-29",
  sha256: "a".repeat(64),
  text: "synthetic,\u00a3",
};
function gateway(
  extra: Record<string, unknown> = {},
  status = 200,
): typeof fetch {
  return (_url, init) => {
    const h = new Headers(init?.headers);
    assert.equal(h.get("x-archive-secret"), config.secret);
    assert.equal(init?.redirect, "error");
    assert.ok(init?.signal);
    assert.equal(
      new TextDecoder().decode(init?.body as Uint8Array),
      input.text,
    );
    return Promise.resolve(Response.json({
      ok: true,
      key: h.get("x-archive-key"),
      bytes: 12,
      userId: input.userId,
      sha256: input.sha256,
      mimeType: "text/csv",
      replay: false,
      ...extra,
    }, { status }));
  };
}
Deno.test("Finance sends exact UTF-8 bytes and reuses the same owner-scoped key", async () => {
  const a = await uploadSource(config, input, gateway());
  const b = await uploadSource(config, input, gateway({ replay: true }));
  assert.ok(a && b && b.replay);
  assert.equal(a.key, b.key);
  assert.ok(
    a.key.startsWith(
      "staging/" + input.userId + "/finance/2026/12/29/statement/aa/",
    ),
  );
});
Deno.test("Finance never accepts unverifiable or rejected receipts", async () => {
  for (
    const extra of [
      { ok: false },
      { bytes: 11 },
      { sha256: "b".repeat(64) },
      { key: "bad" },
      { userId: "other" },
      { mimeType: "text/plain" },
      { replay: null },
    ]
  ) {
    assert.equal(await uploadSource(config, input, gateway(extra)), null);
  }
  for (const status of [401, 403, 502]) {
    assert.equal(await uploadSource(config, input, gateway({}, status)), null);
  }
  await assert.rejects(
    uploadSource(
      config,
      input,
      () => Promise.reject(new DOMException("timeout", "TimeoutError")),
    ),
    { name: "TimeoutError" },
  );
});
Deno.test("Finance fails closed before transmitting secrets to a mismatched environment or oversized body", async () => {
  const never = () => {
    throw Error("unexpected request");
  };
  assert.equal(
    await uploadSource(
      { ...config, endpoint: "https://example.invalid" },
      input,
      never,
    ),
    null,
  );
  assert.equal(
    await uploadSource(config, { ...input, text: "x".repeat(1000001) }, never),
    null,
  );
});
