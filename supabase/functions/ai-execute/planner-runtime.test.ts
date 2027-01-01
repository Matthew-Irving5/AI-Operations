import { strict as assert } from "node:assert";
import {
  londonWeekday,
  readBusyWindow,
  registeredPlannerAdapters,
} from "./planner-runtime.ts";
import {
  GOOGLE_ACCOUNT_EMAILS,
  GOOGLE_ROLE_SCOPES,
} from "../_shared/google-account-config.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.0";
const id = crypto.randomUUID(), user = crypto.randomUUID();
const env: Record<string, string> = {
  PUBLIC_APP_ORIGIN: "https://ai-operations-staging.ai-operations.workers.dev",
  AI_OPERATIONS_ENVIRONMENT: "staging",
  PLANNER_GOOGLE_WRITES_ENABLED: "true",
};
const action = {
  operation: "google_task_create",
  requestId: crypto.randomUUID(),
  idempotencyKey: "planner-fixture",
  timezone: "Europe/London",
  resourceId: "list",
  providerObjectId: null,
  before: null,
  after: { title: "test", completed: false, dueAt: null },
};
Deno.test("runtime registration defaults closed and rejects cross-environment configuration", () => {
  const db = {} as SupabaseClient;
  assert.equal(registeredPlannerAdapters(db, () => undefined).size, 0);
  assert.equal(
    registeredPlannerAdapters(
      db,
      (k) => k === "AI_OPERATIONS_ENVIRONMENT" ? "production" : env[k],
    ).size,
    0,
  );
  assert.equal(
    registeredPlannerAdapters(
      db,
      (k) => k === "PLANNER_GOOGLE_WRITES_ENABLED" ? undefined : env[k],
    ).size,
    0,
  );
});
for (
  const mode of [
    "valid",
    "wrong_user",
    "wrong_email",
    "expired",
    "missing_scope",
    "unselected",
    "revoked",
  ]
) {
  Deno.test("server-owned Planner session " + mode, async () => {
    let mutations = 0, records = 0;
    const account = {
      id,
      scopes: mode === "missing_scope"
        ? []
        : GOOGLE_ROLE_SCOPES.personal_data_source,
      configuration: {
        selected_task_list_ids: mode === "unselected" ? [] : ["list"],
      },
    };
    const db = {
      rpc(name: string, args: Record<string, unknown>) {
        if (name === "planner_approval_expiry") {
          assert.deepEqual(args, { p_user: user, p_request: id });
          return Promise.resolve({
            data: mode === "expired"
              ? "2000-01-01T00:00:00Z"
              : "2099-01-01T00:00:00Z",
            error: null,
          });
        }
        if (name === "record_planner_evidence") {
          assert.equal(args.p_provider, "object");
          records++;
          return Promise.resolve({ data: id, error: null });
        }
        return Promise.resolve({
          data: {
            executionRequest: {
              id,
              userId: mode === "wrong_user" ? id : user,
              actionId: id,
              approvalId: id,
              status: "running",
              attemptCount: 1,
              commandType: action.operation,
              typedParameters: action,
              requiredCapability: "reminder_write",
              authority: "agent_proposal",
              interpretingManagerCode: "personal",
            },
            request: {
              approvalState: "approved",
              riskClass: "low",
              channel: "web_chat",
            },
            freshWebAal2: false,
            capabilities: [{
              capabilityCode: "reminder_write",
              permissions: ["write", "execute"],
            }],
          },
          error: null,
        });
      },
      from(table: string) {
        const filters: Record<string, unknown> = {};
        return {
          select() {
            return this;
          },
          eq(k: string, v: unknown) {
            filters[k] = v;
            return this;
          },
          single() {
            assert.equal(filters.user_id, user);
            if (table === "connections") {
              assert.equal(filters.account_role, "personal_data_source");
              assert.equal(filters.environment, "staging");
              assert.equal(filters.status, "connected");
              return Promise.resolve({
                data: account,
                error: mode === "revoked" ? "missing" : null,
              });
            }
            throw Error("unexpected table");
          },
        };
      },
    } as unknown as SupabaseClient;
    const adapters = registeredPlannerAdapters(
      db,
      (k) => env[k],
      (url, init) => {
        if (String(url).endsWith("/userinfo")) {
          return Promise.resolve(
            Response.json({
              email_verified: true,
              email: mode === "wrong_email"
                ? "other@example.invalid"
                : GOOGLE_ACCOUNT_EMAILS.personal_data_source,
            }),
          );
        }
        if (init?.method === "POST") mutations++;
        return Promise.resolve(
          Response.json({
            id: "object",
            etag: "v1",
            title: "test",
            status: "needsAction",
          }),
        );
      },
      () => Promise.resolve("synthetic"),
    );
    const execute = () =>
      adapters.get(action.operation)!.execute({
        claimToken: id,
        requestId: id,
        userId: user,
        idempotencyKey: action.idempotencyKey,
        parameters: action,
      });
    if (mode === "valid") assert.equal((await execute()).kind, "succeeded");
    else await assert.rejects(execute);
    assert.equal(mutations, mode === "valid" ? 1 : 0);
    assert.equal(records, mutations);
  });
}
Deno.test("bounded calendar query includes buffer and rejects incomplete or ambiguous intervals", async () => {
  const span = {
    startsAt: "2027-01-02T12:00:00Z",
    endsAt: "2027-01-02T13:00:00Z",
  };
  const read = (body: unknown) =>
    readBusyWindow(
      (url) => {
        assert.equal(
          new URL(String(url)).searchParams.get("timeMin"),
          "2027-01-02T11:50:00.000Z",
        );
        return Promise.resolve(Response.json(body));
      },
      "fixture",
      "calendar",
      span,
      10,
    );
  assert.deepEqual(await read({ items: [] }), []);
  await assert.rejects(read({ items: [], nextPageToken: "more" }));
  await assert.rejects(
    read({
      items: [{
        id: "x",
        start: { date: "2027-01-02" },
        end: { date: "2027-01-03" },
      }],
    }),
  );
});

Deno.test("London weekday selects one preference across midnight in BST", () => {
  assert.equal(londonWeekday("2027-07-03T23:30:00Z"), 0);
  assert.equal(londonWeekday("2027-01-02T23:30:00Z"), 6);
});
