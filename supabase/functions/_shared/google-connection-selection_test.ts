import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { handleGoogleSourceSelection } from "../google-connection-sources/selection-handler.ts";

const connectionId = "123e4567-e89b-42d3-a456-426614174000";
const gateId = "123e4567-e89b-42d3-a456-426614174001";
const selection = {
  selected_calendar_ids: ["calendar"],
  selected_drive_file_ids: ["file_A"],
};
const input = { connectionId, mfaGateId: gateId, ...selection };
const request = (body: unknown = input) =>
  new Request("https://example.invalid/google-connection-sources", {
    method: "POST",
    body: JSON.stringify(body),
  });

function fixture() {
  const calls: unknown[] = [];
  const caller = { user: { id: "authenticated-owner" } };
  const deps = {
    authenticate: (_request: Request) =>
      Promise.resolve(caller as typeof caller | null),
    rateAllowed: (_id: string) => Promise.resolve(true),
    ownedConnection: (id: string, userId: string) => {
      calls.push(["lookup", id, userId]);
      return Promise.resolve(
        id === connectionId && userId === caller.user.id
          ? { account_role: "personal_data_source" }
          : null,
      );
    },
    update: (
      identity: typeof caller,
      body: typeof input,
    ): Promise<{ data: unknown; error: unknown }> => {
      calls.push(["update", identity, body]);
      return Promise.resolve({
        data: [{
          status: "updated",
          connection_id: connectionId,
          configuration: selection,
        }],
        error: null,
      });
    },
  };
  return { calls, caller, deps };
}

Deno.test("selection uses authenticated owner and forwards the fresh MFA gate to the RPC", async () => {
  const { calls, caller, deps } = fixture();
  const response = await handleGoogleSourceSelection(request(), deps);
  assertEquals(response.status, 200);
  assertEquals(await response.json(), {
    connectionId,
    configuration: selection,
  });
  assertEquals(calls, [["lookup", connectionId, caller.user.id], [
    "update",
    caller,
    input,
  ]]);
});

Deno.test("unauthenticated, wrong-owner and forbidden-role requests never update", async () => {
  const unauthenticated = fixture();
  unauthenticated.deps.authenticate = () => Promise.resolve(null);
  assertEquals(
    (await handleGoogleSourceSelection(request(), unauthenticated.deps)).status,
    403,
  );
  assertEquals(unauthenticated.calls, []);

  const wrongOwner = fixture();
  wrongOwner.deps.authenticate = () =>
    Promise.resolve({ user: { id: "other-owner" } });
  assertEquals(
    (await handleGoogleSourceSelection(request(), wrongOwner.deps)).status,
    404,
  );
  assertEquals(wrongOwner.calls, [["lookup", connectionId, "other-owner"]]);

  const forbidden = fixture();
  forbidden.deps.ownedConnection = () =>
    Promise.resolve({ account_role: "work_github" });
  assertEquals(
    (await handleGoogleSourceSelection(request(), forbidden.deps)).status,
    403,
  );
  assertEquals(forbidden.calls, []);
});

Deno.test("selection rejects browser-supplied identity and malformed IDs before update", async () => {
  for (
    const body of [
      { ...input, userId: "other-owner" },
      { ...input, mfaGateId: "invalid" },
      { ...input, selected_drive_file_ids: ["file_A", "file_A"] },
      { ...input, selected_drive_file_ids: ["bad\u0000id"] },
    ]
  ) {
    const { calls, deps } = fixture();
    assertEquals(
      (await handleGoogleSourceSelection(request(body), deps)).status,
      400,
    );
    assertEquals(calls, []);
  }
});

Deno.test("MFA gate denial and unconfirmed RPC results fail closed", async () => {
  for (
    const code of [
      "fresh_mfa_required",
      "mfa_gate_wrong_user",
      "mfa_gate_invalid_action",
      "mfa_gate_expired",
      "mfa_gate_replayed",
    ]
  ) {
    const { deps } = fixture();
    deps.update = () => Promise.resolve({ data: [{ code }], error: null });
    const response = await handleGoogleSourceSelection(request(), deps);
    assertEquals(response.status, 403);
    assertEquals(await response.json(), { code });
  }
  const { deps } = fixture();
  deps.update = () => Promise.resolve({ data: [], error: null });
  assertEquals(
    (await handleGoogleSourceSelection(request(), deps)).status,
    500,
  );
});
