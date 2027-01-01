import { type HistoryInput, reconcileMailbox } from "../_shared/gmail-watch.ts";
const now = Date.parse("2026-12-29T10:00:00Z");
const mailbox = "synthetic@example.invalid";
function fixture() {
  const messages = new Map<string, unknown>();
  const hits: string[] = [];
  let cursor = "9007199254740993";
  const input: HistoryInput = {
    now,
    mailbox,
    cursor,
    expiresAt: new Date(now + 7 * 86400000).toISOString(),
    request: (path) => {
      hits.push(path);
      return Promise.resolve(Response.json(
        path === "profile"
          ? { emailAddress: mailbox, historyId: "9007199254740996" }
          : path.startsWith("history?")
          ? {
            historyId: "9007199254740995",
            history: [{
              id: "9007199254740994",
              messagesAdded: [{ message: { id: "one" } }, {
                message: { id: "one" },
              }],
            }],
          }
          : { id: "one" },
      ));
    },
    verify: () => ({
      gmailMessageId: "one",
      gmailThreadId: "thread",
      rfcMessageId: "<id@example.invalid>",
      receivedAt: new Date(now).toISOString(),
      body: "Synthetic",
    }),
    commit: (next, _expiry, rows) => {
      const size = messages.size;
      cursor = next;
      for (const m of rows) messages.set(m.gmailMessageId, m);
      return Promise.resolve(messages.size - size);
    },
  };
  return { input, hits, messages, cursor: () => cursor };
}
Deno.test("missed push pulls history, duplicate and older signals do no work", async () => {
  const f = fixture();
  const first = await reconcileMailbox(f.input);
  if (
    first.state !== "committed" || first.inserted !== 1 ||
    f.hits.length !== 3 || f.cursor() !== "9007199254740995"
  ) throw Error("history");
  for (const signal of [f.cursor(), "9007199254740994"]) {
    const result = await reconcileMailbox({
      ...f.input,
      cursor: f.cursor(),
      signal,
    });
    if (
      result.state !== "duplicate" || f.hits.length !== 3 ||
      f.messages.size !== 1
    ) throw Error("duplicate");
  }
});
Deno.test("expired history uses bounded recovery and does not checkpoint incomplete recovery", async () => {
  for (const full of [true, false]) {
    const f = fixture();
    const result = await reconcileMailbox({
      ...f.input,
      request: (path) =>
        path.startsWith("history?")
          ? Promise.resolve(new Response(null, { status: 404 }))
          : path.startsWith("messages?")
          ? Promise.resolve(
            Response.json({
              messages: [{ id: "one" }],
              nextPageToken: full ? "more" : undefined,
            }),
          )
          : f.input.request(path),
    });
    if (
      full
        ? (result.state !== "degraded" || f.cursor() !== f.input.cursor)
        : (result.state !== "recovered" || f.messages.size !== 1)
    ) throw Error("recovery");
  }
});
Deno.test("quota, mismatched identity and failed commits never advance history", async () => {
  for (const mode of ["quota", "owner", "write"]) {
    const f = fixture();
    const result = await reconcileMailbox({
      ...f.input,
      mailbox: mode === "owner" ? "other@example.invalid" : mailbox,
      request: (path) =>
        mode === "quota" && path.startsWith("history?")
          ? Promise.resolve(new Response(null, { status: 429 }))
          : f.input.request(path),
      commit: () => Promise.reject(Error("sensitive")),
    });
    if (
      result.state !== "degraded" || result.retryAfterSeconds !== 300 ||
      f.cursor() !== f.input.cursor ||
      JSON.stringify(result).includes("sensitive")
    ) throw Error(mode);
  }
});
Deno.test("initial watch saves profile watermark without importing old commands", async () => {
  const f = fixture();
  const result = await reconcileMailbox({
    ...f.input,
    cursor: null,
    expiresAt: null,
    request: (path) =>
      path === "watch"
        ? Promise.resolve(
          Response.json({
            historyId: "9007199254740997",
            expiration: String(now + 86400000),
          }),
        )
        : f.input.request(path),
  });
  if (
    result.state !== "committed" || f.cursor() !== "9007199254740996" ||
    f.messages.size
  ) throw Error("seed");
});
