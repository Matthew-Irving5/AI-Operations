import { strict as assert } from "node:assert";
import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import { readPage as readPageWithValidator } from "./read.ts";
import { conversationEntityLinkSchema } from "./links_test_fixture.ts";

const readPage = (
  ...args: Parameters<typeof readPageWithValidator> extends
    [...infer A, unknown] ? A
    : never
) => readPageWithValidator(...args, conversationEntityLinkSchema);

const id = (n: number) =>
  "11111111-1111-4111-8111-" + String(n).padStart(12, "0");
const owner = id(500);
const chat = {
  id: id(400),
  user_id: owner,
  status: "open",
  subject: "Example",
  current_manager_code: "personal",
  originating_channel: "web_chat",
  last_message_at: null,
  execution_state_summary: {
    state: null,
    activeRunId: null,
    updatedAt: null,
    trace: "private",
  },
};
const client = (fetchPage: (url: URL) => unknown) =>
  createClient("https://fixture.invalid", "fixture", {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: (input) =>
        Promise.resolve(Response.json(fetchPage(new URL(String(input))))),
    },
  });

Deno.test("100 tied timeline rows survive a newer append between pages", async () => {
  const records = Array.from({ length: 100 }, (_, i) => ({
    id: id(100 - i),
    conversation_id: chat.id,
    created_at: "2026-12-01T12:00:00.123456+00:00",
    body_text: "Synthetic",
    sender_kind: "user",
    channel: "web_chat",
    semantic_type: "request",
    processing_status: "received",
  }));
  const db = client((url) => {
    const params = url.searchParams;
    assert.equal(params.get("user_id"), "eq." + owner);
    if (url.pathname.endsWith("/conversations")) {
      assert.equal(params.get("id"), "eq." + chat.id);
      return [chat];
    }
    if (url.pathname.endsWith("/conversation_entity_links")) {
      assert.equal(params.get("conversation_id"), "eq." + chat.id);
      return [];
    }
    assert.equal(params.get("conversation_id"), "eq." + chat.id);
    assert.equal(params.get("order"), "created_at.desc,id.desc");
    assert.equal(params.get("limit"), "14");
    const predicate = params.get("or");
    const previous = predicate?.match(/id\.lt\.([a-f0-9-]+)/)?.[1];
    if (predicate) {
      assert.equal(
        predicate,
        "(created_at.lt.2026-12-01T12:00:00.123456+00:00,and(created_at.eq.2026-12-01T12:00:00.123456+00:00,id.lt." +
          previous + "))",
      );
    }
    return records.filter((row) => !previous || row.id < previous).slice(0, 14);
  });
  const seen: string[] = [];
  let cursor;
  for (let i = 0; i < 8; i++) {
    const response = await readPage(db, owner, {
      operation: "timeline",
      conversationId: chat.id,
      limit: 13,
      cursor,
    });
    assert.equal(response.status, 200);
    const page = await response.json();
    assert.equal("trace" in page.conversation.execution_state_summary, false);
    for (const item of page.items) seen.push(item.id);
    cursor = page.nextCursor;
    if (i === 0) {
      records.unshift({
        ...records[0]!,
        id: id(101),
        created_at: "2026-12-02T00:00:00Z",
      });
    }
  }
  assert.equal(cursor, null);
  assert.deepEqual(seen, Array.from({ length: 100 }, (_, i) => id(100 - i)));
});

Deno.test("timeline returns compact links only for visible owner-scoped messages", async () => {
  const message = {
    id: id(1),
    conversation_id: chat.id,
    created_at: "2026-12-01T12:00:00Z",
    body_text: "Synthetic",
    sender_kind: "user",
    channel: "web_chat",
    semantic_type: "request",
    processing_status: "received",
  };
  const link = {
    id: id(2),
    user_id: owner,
    conversation_id: chat.id,
    message_id: message.id,
    entity_type: "evidence_reference",
    entity_id: id(3),
    relation: "supports",
    created_at: message.created_at,
    trace: "private",
    url: "https://private.invalid",
  };
  for (const invalid of [false, true]) {
    const db = client((url) => {
      if (url.pathname.endsWith("/conversations")) return [chat];
      if (url.pathname.endsWith("/conversation_messages")) return [message];
      assert.ok(url.pathname.endsWith("/conversation_entity_links"));
      assert.equal(url.searchParams.get("user_id"), "eq." + owner);
      assert.equal(url.searchParams.get("conversation_id"), "eq." + chat.id);
      assert.equal(
        url.searchParams.get("message_id"),
        "in.(" + message.id + ")",
      );
      return [invalid ? { ...link, user_id: id(999) } : link];
    });
    const response = await readPage(db, owner, {
      operation: "timeline",
      conversationId: chat.id,
    });
    if (invalid) assert.equal(response.status, 502);
    else {
      assert.equal(response.status, 200);
      const page = await response.json();
      assert.deepEqual(page.items[0].links, [{
        id: link.id,
        entityType: link.entity_type,
        entityId: link.entity_id,
        relation: link.relation,
      }]);
    }
  }
});

Deno.test("list pages retain tied recency and undated rows without duplicates", async () => {
  const at = "2026-12-01T12:00:00.123456+00:00";
  const records = Array.from({ length: 103 }, (_, index) => ({
    ...chat,
    id: id(103 - index),
    originating_channel: index % 2 ? "gmail" : "web_chat",
    last_message_at: index < 90 ? at : null,
  }));
  const db = client((url) => {
    const params = url.searchParams;
    assert.equal(params.get("user_id"), "eq." + owner);
    assert.equal(params.get("order"), "last_message_at.desc.nullslast,id.desc");
    assert.equal(params.get("limit"), "26");
    const logic = params.get("or");
    const nullId = params.get("id");
    if (logic) {
      assert.ok(logic.includes("last_message_at.lt." + at));
      assert.ok(logic.includes("last_message_at.is.null"));
      const cursorId = /id\.lt\.([0-9a-f-]+)/.exec(logic)?.[1];
      assert.ok(cursorId);
      return records.filter((record) =>
        record.last_message_at === null || record.id < cursorId
      ).slice(0, 26);
    }
    if (nullId) {
      assert.equal(params.get("last_message_at"), "is.null");
      return records.filter((record) =>
        record.last_message_at === null && record.id < nullId.slice(3)
      ).slice(0, 26);
    }
    return records.slice(0, 26);
  });
  const seen: string[] = [];
  let cursor: { at: string | null; id: string } | null = null;
  do {
    const response = await readPage(db, owner, {
      operation: "list",
      limit: 25,
      ...(cursor ? { cursor } : {}),
    });
    assert.equal(response.status, 200);
    const page = await response.json();
    seen.push(...page.items.map((item: { id: string }) => item.id));
    cursor = page.nextCursor;
  } while (cursor);
  assert.deepEqual(seen, records.map((record) => record.id));
  assert.equal(new Set(seen).size, 103);
});

Deno.test("null last-message cursors continue by ID and retain owner scope", async () => {
  const db = client((url) => {
    assert.equal(url.searchParams.get("user_id"), "eq." + owner);
    assert.equal(
      url.searchParams.get("order"),
      "last_message_at.desc.nullslast,id.desc",
    );
    assert.equal(url.searchParams.get("last_message_at"), "is.null");
    assert.equal(url.searchParams.get("id"), "lt." + id(402));
    return [{ ...chat, id: id(401) }, chat];
  });
  const page = await (await readPage(db, owner, {
    operation: "list",
    limit: 1,
    cursor: { at: null, id: id(402) },
  })).json();
  assert.deepEqual(page.nextCursor, { at: null, id: id(401) });
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].originating_channel, "web_chat");
});

Deno.test("invalid filters and an inaccessible conversation never fetch messages", async () => {
  let calls = 0;
  const db = client((url) => {
    calls++;
    assert.ok(url.pathname.endsWith("/conversations"));
    return [];
  });
  for (
    const body of [{ operation: "list", userId: owner }, {
      operation: "list",
      cursor: { at: "bad,id.gt.1", id: id(4) },
    }, { operation: "list", limit: 101 }]
  ) {
    assert.equal((await readPage(db, owner, body)).status, 400);
  }
  assert.equal(calls, 0);
  assert.equal(
    (await readPage(db, owner, {
      operation: "timeline",
      conversationId: chat.id,
    })).status,
    404,
  );
  assert.equal(calls, 1);
});

Deno.test("unread checkpoint sends explicit IDs for the authenticated owner only", async () => {
  let calls = 0;
  const db = createClient("https://fixture.invalid", "fixture", {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: (input, init) => {
        calls++;
        assert.ok(String(input).endsWith("/rpc/conversation_unread"));
        assert.deepEqual(JSON.parse(String(init?.body)), {
          p_user_id: owner,
          p_conversation_id: chat.id,
          p_seen_messages: [id(1)],
          p_seen_attention: [],
        });
        return Promise.resolve(
          Response.json({
            count: 1,
            items: [{ kind: "attention", id: id(2) }],
          }),
        );
      },
    },
  });
  const body = {
    operation: "unread",
    conversationId: chat.id,
    seenMessages: [id(1)],
  };
  const response = await readPage(db, owner, body);
  assert.deepEqual(await response.json(), {
    count: 1,
    items: [{ kind: "attention", id: id(2) }],
  });
  for (
    const patch of [{ userId: owner }, {
      seenAttention: Array(100).fill(id(2)),
    }, { seenMessages: ["invalid"] }]
  ) {
    assert.equal(
      (await readPage(db, owner, { ...body, ...patch })).status,
      400,
    );
  }
  assert.equal(calls, 1);
});

Deno.test("unread summary rejects private fields and inconsistent counts", async () => {
  for (
    const result of [{ count: 1, items: [] }, {
      count: 0,
      items: [],
      trace: "private",
    }]
  ) {
    const response = await readPage(client(() => result), owner, {
      operation: "unread",
      conversationId: chat.id,
    });
    assert.equal(response.status, 502);
  }
});
