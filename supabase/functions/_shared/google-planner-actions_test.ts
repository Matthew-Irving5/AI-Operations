import { writeClaimedPlannerAction as write } from "./google-planner-actions.ts";
import {
  GOOGLE_ACCOUNT_EMAILS,
  GOOGLE_ROLE_SCOPES,
} from "./google-account-config.ts";
import { strict as assert } from "node:assert";
const auth = {
  role: "personal_data_source",
  email: GOOGLE_ACCOUNT_EMAILS.personal_data_source,
  scopes: GOOGLE_ROLE_SCOPES.personal_data_source,
  token: "fixture",
  connected: true,
  selected: ["list"],
};
const task = {
  title: "fixture",
  completed: false,
  dueAt: "2027-07-01T23:30:00Z",
};
const base = {
  requestId: "12345678-1234-4111-8111-123456789012",
  operation: "google_task_create",
  resourceId: "list",
  providerObjectId: null,
  timezone: "Europe/London",
  before: null,
  after: task,
} as const;
const row = {
  id: "abc",
  etag: "v1",
  title: "fixture",
  status: "needsAction",
  due: "2027-07-02T00:00:00.000Z",
};
function mock(...responses: unknown[]) {
  const calls: Request[] = [];
  const transport: typeof fetch = (url, init) => {
    calls.push(new Request(url, init));
    const value = responses.shift();
    if (value === undefined) throw new Error("timeout");
    return Promise.resolve(
      typeof value === "number"
        ? new Response(null, { status: value })
        : Response.json(value),
    );
  };
  return { calls, transport };
}
Deno.test("task create needs matching readback and London due day", async () => {
  const m = mock(row, row);
  const result = await write(base, auth, m.transport);
  assert.equal(result.kind, "succeeded");
  assert.equal(result.providerId, "abc");
  assert.deepEqual(m.calls.map((c) => c.method), ["POST", "GET"]);
  assert.equal((await m.calls[0].json()).due, row.due);
  assert.equal(
    m.calls[1].url,
    "https://tasks.googleapis.com/tasks/v1/lists/list/tasks/abc",
  );
});
Deno.test("never retry ambiguous writes or report a phantom success", async () => {
  for (
    const [responses, kind] of [
      [[409], "unknown"],
      [[429], "failed"],
      [[], "unknown"],
      [[row], "unknown"],
      [[row, { ...row, title: "different" }], "unknown"],
      [[row, 403], "unknown"],
    ] as const
  ) {
    const m = mock(...responses);
    assert.equal((await write(base, auth, m.transport)).kind, kind);
    assert.equal(m.calls.filter((c) => c.method !== "GET").length, 1);
  }
});
Deno.test("wrong account, revocation, missing scope or selection prevent access", async () => {
  for (
    const change of [
      { connected: false },
      { email: "wrong@example.invalid" },
      { role: "ai_operations_mailbox" },
      { scopes: [] },
      { selected: [] },
    ]
  ) {
    const m = mock();
    assert.equal(
      (await write(base, { ...auth, ...change }, m.transport)).kind,
      "failed",
    );
    assert.equal(m.calls.length, 0);
  }
});
Deno.test("task patch, completion and deletion check stale state and ETag", async () => {
  for (const op of ["update", "complete", "delete"]) {
    const after = op === "delete"
      ? null
      : op === "complete"
      ? { ...task, completed: true }
      : { ...task, title: "updated" };
    const action = {
      ...base,
      providerObjectId: row.id,
      before: task,
      after,
      operation: "google_task_" + op,
    };
    const last = {
      ...row,
      title: after?.title,
      status: after?.completed ? "completed" : "needsAction",
    };
    const m = mock(row, after ? last : 204, after ? last : 404);
    assert.equal((await write(action, auth, m.transport)).kind, "succeeded");
    assert.equal(m.calls[1].headers.get("if-match"), row.etag);
    assert.equal(m.calls[1].method, after ? "PATCH" : "DELETE");
    const stale = mock({ ...row, title: "external edit" });
    assert.equal((await write(action, auth, stale.transport)).kind, "failed");
    assert.equal(stale.calls.length, 1);
  }
});
Deno.test("managed calendar create, update, cancellation and unmanaged manual event refusal", async () => {
  const event = {
    title: "fixture",
    startsAt: "2027-07-02T10:00:00+01:00",
    endsAt: "2027-07-02T11:00:00+01:00",
  };
  const item = {
    id: base.requestId.replaceAll("-", ""),
    etag: "v1",
    summary: event.title,
    start: { dateTime: event.startsAt },
    end: { dateTime: event.endsAt },
    extendedProperties: { private: { aiOperations: "planner" } },
  };
  for (const op of ["create", "update", "delete"]) {
    const before = op === "create" ? null : event;
    const after = op === "delete" ? null : { ...event, title: "changed" };
    const action = {
      ...base,
      operation: "google_calendar_event_" + op,
      providerObjectId: before ? item.id : null,
      before,
      after,
    };
    const m = mock(
      ...(before ? [item] : []),
      after ? item : 204,
      after ? { ...item, summary: after.title } : 410,
    );
    assert.equal((await write(action, auth, m.transport)).kind, "succeeded");
    if (before) {
      const manual = mock({ ...item, extendedProperties: {} });
      assert.equal(
        (await write(action, auth, manual.transport)).kind,
        "failed",
      );
      assert.equal(manual.calls.length, 1);
    } else assert.equal((await m.calls[0].json()).id, item.id);
  }
});

Deno.test("completion cannot silently alter a task and updates cannot complete it", async () => {
  for (const operation of ["google_task_update", "google_task_complete"]) {
    const m = mock(row);
    const result = await write(
      {
        ...base,
        operation,
        before: task,
        providerObjectId: row.id,
        after: { ...task, title: "altered", completed: true },
      },
      auth,
      m.transport,
    );
    assert.equal(result.kind, "failed");
    assert.equal(m.calls.length, 0);
  }
});
