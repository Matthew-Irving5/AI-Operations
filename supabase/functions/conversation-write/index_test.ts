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
  link: () => Promise.reject(new Error("unexpected link")),
  canTransition: () => false,
  transition: () => Promise.reject(new Error("unexpected transition")),
  manager: z.literal("finance"),
  semantic: z.literal("request"),
  append: () => Promise.reject(new Error("unexpected append")),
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

const append = {
  operation: "append",
  conversationId,
  correlationId,
  deduplicationKey: "sample-key",
  semanticType: "request",
  bodyText: "abc",
};
Deno.test("append binds verified owner, hashes the exact body and preserves replay status", async () => {
  for (const duplicate of [false, true]) {
    const response = await handle(request(append), {
      ...deps,
      append: (args) => {
        assert.deepEqual(args, {
          p_user_id: owner,
          p_conversation_id: conversationId,
          p_deduplication_key: "sample-key",
          p_message: {
            body_text: "abc",
            body_sha256:
              "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            semantic_type: "request",
            correlation_id: correlationId,
          },
        });
        return Promise.resolve({
          data: { message_id: correlationId, duplicate },
          error: null,
        });
      },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      messageId: correlationId,
      duplicate,
    });
  }
});

Deno.test("append rejects identity, channel, reference and digest spoofing before writing", async () => {
  for (
    const patch of [
      { channel: "gmail" },
      { userId: owner },
      { authority: "verified_user" },
      { managerCode: "finance" },
      { bodyReference: "external" },
      { bodySha256: "fake" },
      { semanticType: "bogus" },
      { correlationId: "" },
      { bodyText: "  " },
      { bodyText: "\0" },
      { deduplicationKey: "short" },
    ]
  ) {
    assert.equal(
      (await handle(request({ ...append, ...patch }), deps)).status,
      400,
    );
  }
  assert.equal(
    (await handle(request({ ...append, channel: "gmail" }, ""), deps)).status,
    401,
  );
  assert.equal(
    (await handle(request(append), {
      ...deps,
      allowed: () => Promise.resolve(false),
    })).status,
    403,
  );
});

Deno.test("append maps ownership, closed conversations, conflicts and invalid results", async () => {
  for (
    const [code, status, expected] of [
      ["42501", 403, "forbidden"],
      ["55000", 409, "conversation_not_open"],
      ["23505", 409, "message_replay_conflict"],
      ["22023", 400, "invalid_message_input"],
      ["", 502, "message_unavailable"],
    ] as const
  ) {
    const response = await handle(request(append), {
      ...deps,
      append: () =>
        Promise.resolve({ data: {}, error: code ? { code } : null }),
    });
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { code: expected });
  }
});

Deno.test("lifecycle changes require policy, verified owner and matching prior state", async () => {
  const data = {
    operation: "transition",
    conversationId,
    from: "open",
    to: "closed",
  };
  const forbidden = await handle(
    request({ ...data, from: "archived", to: "open" }),
    deps,
  );
  assert.equal(forbidden.status, 409);
  assert.equal(
    (await handle(request({ ...data, userId: owner }), deps)).status,
    400,
  );
  const allowed = {
    ...deps,
    canTransition: (from: string, to: string) =>
      from === "open" && to === "closed",
  };
  const changed = await handle(request(data), {
    ...allowed,
    transition: (...args) => {
      assert.deepEqual(args, [owner, conversationId, "open", "closed"]);
      return Promise.resolve({
        data: { id: conversationId, status: "closed" },
        error: null,
      });
    },
  });
  assert.deepEqual(await changed.json(), { conversationId, status: "closed" });
  const stale = await handle(request(data), {
    ...allowed,
    transition: () => Promise.resolve({ data: null, error: null }),
  });
  assert.equal(stale.status, 409);
  assert.deepEqual(await stale.json(), { code: "conversation_state_conflict" });
});

Deno.test("only owner-scoped context links can be attached to a message", async () => {
  const input = {
    operation: "link",
    conversationId,
    messageId: correlationId,
    entityId: crypto.randomUUID(),
    entityType: "report",
  };
  const id = crypto.randomUUID();
  for (
    const entityType of [
      "workflow_run",
      "report",
      "action",
      "evidence_reference",
    ]
  ) {
    const response = await handle(request({ ...input, entityType }), {
      ...deps,
      link: (args) => {
        assert.deepEqual(args, {
          user_id: owner,
          conversation_id: conversationId,
          message_id: correlationId,
          entity_id: input.entityId,
          entity_type: entityType,
          relation: "context",
        });
        return Promise.resolve({ data: { id }, error: null });
      },
    });
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { linkId: id });
  }
  for (
    const patch of [
      { userId: owner },
      { relation: "produced_by" },
      { managerCode: "travel" },
      { messageId: null },
      { entityType: "trace" },
    ]
  ) {
    assert.equal(
      (await handle(request({ ...input, ...patch }), deps)).status,
      400,
    );
  }
  for (
    const [code, status] of [["23503", 404], ["23505", 409], [
      "other",
      502,
    ]] as const
  ) {
    assert.equal(
      (await handle(request(input), {
        ...deps,
        link: () => Promise.resolve({ data: null, error: { code } }),
      })).status,
      status,
    );
  }
});
