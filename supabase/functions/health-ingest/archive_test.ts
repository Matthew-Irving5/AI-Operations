import { strict as assert } from "node:assert";
import { archiveHealth, authorizedExport } from "./archive.ts";
const config = {
  project: "https://jqtssfrfocnibffdkqch.supabase.co",
  endpoint:
    "https://ai-operations-staging.ai-operations.workers.dev/api/archive/upload",
  secret: "fixture".repeat(6),
};
const id = "11111111-1111-4111-8111-111111111111";
const raw = JSON.stringify({ samples: [] });
const date = "2026-12-29T00:00:00Z";
Deno.test("Integration secret is required and owner or MFA overrides are rejected", () => {
  const check = (headers: Record<string, string>) =>
    authorizedExport(
      new Request("https://example.test", { headers }),
      config.secret,
    );
  assert.equal(check({ "x-health-ingest-secret": config.secret }), true);
  assert.equal(check({ authorization: "Bearer stale" }), false);
  for (const key of ["x-user-id", "x-mfa-gate-id", "x-mfa-action-gate"]) {
    assert.equal(
      check({ "x-health-ingest-secret": config.secret, [key]: "replayed" }),
      false,
    );
  }
});
Deno.test("Health verifies immutable identity, hash and exact bytes on replay", async () => {
  const send =
    (extra: Record<string, unknown>): typeof fetch => (_url, init) => {
      const h = new Headers(init?.headers);
      assert.equal(h.get("x-archive-domain"), "health");
      assert.equal(new TextDecoder().decode(init?.body as Uint8Array), raw);
      return Promise.resolve(
        Response.json({
          ok: true,
          key: h.get("x-archive-key"),
          userId: id,
          bytes: raw.length,
          sha256: h.get("x-content-sha256"),
          mimeType: "application/json",
          replay: false,
          ...extra,
        }),
      );
    };
  const result = await archiveHealth(config, id, raw, date, send({}));
  assert.ok(result?.key.startsWith("staging/" + id + "/health/2026/12/29/"));
  assert.deepEqual(
    await archiveHealth(config, id, raw, date, send({ replay: true })),
    { ...result, replay: true },
  );
  for (
    const extra of [{ sha256: "incorrect" }, { userId: "wrong" }, { bytes: 1 }]
  ) assert.equal(await archiveHealth(config, id, raw, date, send(extra)), null);
});
Deno.test("No receipt for forged owner, rejected credentials or gateway outage", async () => {
  const offline = () => Promise.reject(new Error("offline"));
  for (const key of ["ownerId", "user_id", "mfaGateId"]) {
    assert.equal(
      await archiveHealth(
        config,
        id,
        JSON.stringify({ [key]: "spoof" }),
        date,
        offline,
      ),
      null,
    );
  }
  assert.equal(
    await archiveHealth(
      config,
      id,
      raw,
      date,
      () => Promise.resolve(new Response(null, { status: 403 })),
    ),
    null,
  );
  await assert.rejects(
    archiveHealth(config, id, raw, date, offline),
    /offline/,
  );
});
