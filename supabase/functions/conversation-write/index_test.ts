import { strict as assert } from "node:assert";
import { z } from "npm:zod@4.6.6";
import { handle } from "./handler.ts";

const owner = "11111111-1111-4111-8111-111111111111";
const correlationId = "22222222-2222-4222-8222-222222222222";
const conversationId = "33333333-3333-4333-8333-333333333333";
const token = (sub = owner, aal = "aal2") =>
  "test." + btoa(JSON.stringify({ sub, aal })) + ".signature";
const input = {
  operation: "create",
  originatingChannel: "web_chat",
  managerCode: "finance",
  subject: " Test ",
  correlationId,
};
const request = (body: unknown = input, jwt = token()) =>
  new Request("http://localhost", {
    method: "POST",
    headers: jwt ? { authorization: "Bearer " + jwt } : {},
    body: JSON.stringify(body),
  });
const deps: Parameters<typeof handle>[1] = {
  lookup: () => Promise.resolve({ data: { user: { id: owner } }, error: null }),
  allowed: (jwt) => Promise.resolve(jwt === token()),
  manager: z.literal("finance"),
  quota: (id) => Promise.resolve(id === owner),
  create: () => Promise.reject(new Error("unexpected write")),
};

Deno.test("web create forwards only verified owner and maps create or replay", async () => {
  for (const created of [true, false]) {
    const response = await handle(request(), {
      ...deps,
      create: (args) => {
        assert.deepEqual(args, {
          p_user_id: owner,
          p_originating_channel: "web_chat",
          p_manager_code: "finance",
          p_subject: "Test",
          p_correlation_id: correlationId,
        });
        return Promise.resolve({
          data: { conversation_id: conversationId, created },
          error: null,
        });
      },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { conversationId, created });
  }
});

Deno.test("rejects unsupported channel, identity, operation and invalid input before quota", async () => {
  let calls = 0;
  for (
    const patch of [
      { originatingChannel: "gmail" },
      { userId: owner },
      { operation: "append" },
      { managerCode: "unknown" },
      { subject: " " },
      { subject: "a".repeat(999) },
      { correlationId: "bad" },
      { gmailThreadId: "spoof" },
    ]
  ) {
    assert.equal(
      (await handle(request({ ...input, ...patch }), {
        ...deps,
        quota: () => {
          calls++;
          return Promise.resolve(false);
        },
      })).status,
      400,
    );
  }
  assert.equal(calls, 0);
});

Deno.test("rejects missing or mismatched identity, insufficient assurance, non-owner and quota denial", async () => {
  for (const jwt of ["", token(conversationId), token(owner, "aal1")]) {
    assert.equal((await handle(request(input, jwt), deps)).status, 401);
  }
  assert.equal(
    (await handle(request(), {
      ...deps,
      lookup: () => Promise.resolve({ data: { user: null }, error: "invalid" }),
    })).status,
    401,
  );
  assert.equal(
    (await handle(request(), {
      ...deps,
      allowed: () => Promise.resolve(false),
    })).status,
    403,
  );
  assert.equal(
    (await handle(request(), { ...deps, quota: () => Promise.resolve(false) }))
      .status,
    429,
  );
  assert.equal(
    (await handle(new Request("http://localhost"), deps)).status,
    405,
  );
});

Deno.test("RPC denial, conflict and malformed results fail closed", async () => {
  for (
    const [code, status] of [["42501", 403], ["23505", 409], ["22023", 400], [
      "other",
      502,
    ], ["", 502]] as const
  ) {
    const response = await handle(
      request({ ...input, subject: "x".repeat(998) }),
      {
        ...deps,
        create: () =>
          Promise.resolve({
            data: { created: true },
            error: code ? { code } : null,
          }),
      },
    );
    assert.equal(response.status, status);
  }
});
