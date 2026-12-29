import { strict as assert } from "node:assert";
import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import { readPage } from "./read.ts";
import { searchInput } from "./search.ts";
import { conversationEntityLinkSchema } from "./links_test_fixture.ts";

const id = (n: number) =>
  "11111111-1111-4111-8111-" + String(n).padStart(12, "0");
const owner = id(500);

Deno.test("search rejects every embedded ASCII control and wildcard", () => {
  for (
    const code of [...Array.from({ length: 32 }, (_, index) => index), 127]
  ) {
    assert.equal(
      searchInput.safeParse({
        operation: "search",
        query: "a" + String.fromCharCode(code) + "b",
      }).success,
      false,
    );
  }
  assert.equal(
    searchInput.safeParse({ operation: "search", query: "a*b" }).success,
    false,
  );
  assert.equal(
    searchInput.safeParse({ operation: "search", query: "café 🌍" }).success,
    true,
  );
});
const chat = (n: number, user = owner) => ({
  id: id(n),
  user_id: user,
  subject: "Example",
  status: "open",
  current_manager_code: "personal",
  originating_channel: "gmail",
  last_message_at: null,
  matches: [{ id: id(700), body_reference: "private" }],
  metadata: { trace: "private" },
});

function client(fetchPage: (url: URL) => unknown) {
  return createClient("https://fixture.invalid", "fixture", {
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
}

Deno.test("search scopes both conversation and message, projects metadata and paginates", async () => {
  const db = client((url) => {
    const params = url.searchParams;
    assert.ok(url.pathname.endsWith("/conversations"));
    assert.equal(params.get("user_id"), "eq." + owner);
    assert.equal(params.get("matches.user_id"), "eq." + owner);
    assert.equal(params.get("matches.sender_kind"), "in.(user,manager)");
    assert.equal(params.get("matches.body_text"), "ilike.%a\\%b\\_%");
    assert.equal(params.get("matches.limit"), "1");
    assert.equal(params.get("order"), "id.desc");
    assert.equal(params.get("limit"), "2");
    assert.equal(params.get("id"), "lt." + id(402));
    assert.ok(params.get("or")?.includes("matches.not.is.null"));
    assert.ok(params.get("or")?.includes("subject.ilike."));
    return [chat(401), chat(400)];
  });
  const response = await readPage(db, owner, {
    operation: "search",
    query: "a%b_",
    limit: 1,
    cursor: id(402),
  }, conversationEntityLinkSchema);
  assert.equal(response.status, 200);
  const page = await response.json();
  assert.equal(page.nextCursor, id(401));
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].id, id(401));
  assert.equal("matches" in page.items[0], false);
  assert.equal("metadata" in page.items[0], false);
});

Deno.test("search rejects invalid input and fails closed for wrong-owner results", async () => {
  let calls = 0;
  const db = client(() => {
    calls++;
    return [chat(400, id(999))];
  });
  for (const query of ["x", "*", "a".repeat(101), "a\nb"]) {
    const response = await readPage(db, owner, {
      operation: "search",
      query,
    }, conversationEntityLinkSchema);
    assert.equal(response.status, 400);
  }
  assert.equal(calls, 0);
  const response = await readPage(db, owner, {
    operation: "search",
    query: "example",
  }, conversationEntityLinkSchema);
  assert.equal(response.status, 502);
});
Deno.test("search escapes backslashes before LIKE wildcards and quoted logic", async () => {
  const db = client((url) => {
    const params = url.searchParams;
    assert.equal(params.get("matches.body_text"), String.raw`ilike.%a\\b\%\_%`);
    assert.ok(params.get("or")?.includes(String.raw`a\\\\b`));
    return [];
  });
  const response = await readPage(db, owner, {
    operation: "search",
    query: String.raw`a\b%_`,
  }, conversationEntityLinkSchema);
  assert.equal(response.status, 200);
});
