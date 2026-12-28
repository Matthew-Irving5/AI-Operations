import { createCanonicalActionRpc } from "./canonical-action-store.ts";
const user = "11111111-1111-4111-8111-111111111111";
const id = "22222222-2222-4222-8222-222222222222";
const args = {
  p_execution_request_id: id,
  p_user_id: user,
  p_idempotency_key: "test-key",
  p_request_fingerprint: "sha256:" + "a".repeat(64),
};
async function denied(call: Promise<unknown>, reason: string) {
  try {
    await call;
  } catch (error) {
    if (error instanceof Error && error.message === reason) return;
    throw error;
  }
  throw new Error("unexpected_success");
}
Deno.test("only bound methods and owner may reach the trusted client", async () => {
  const calls: string[] = [];
  const rpc = createCanonicalActionRpc(
    {
      rpc: (name) => {
        calls.push(name);
        return Promise.resolve({ data: { kind: "missing" }, error: null });
      },
    },
    user,
    id,
  );
  await denied(
    rpc("claim_canonical_action_execution", { ...args, p_user_id: id }),
    "action_rpc_identity_invalid",
  );
  await denied(
    rpc("claim_canonical_action_execution", {
      ...args,
      p_execution_request_id: user,
    }),
    "action_rpc_identity_invalid",
  );
  await denied(
    rpc("lookup_canonical_action_execution", { ...args, role: "service_role" }),
    "action_rpc_identity_invalid",
  );
  await denied(rpc("delete" as never, args), "action_rpc_forbidden");
  await rpc("lookup_canonical_action_execution", args);
  if (calls.join() !== "lookup_canonical_action_execution") {
    throw new Error("unexpected_rpc");
  }
});
Deno.test("foreign loaded request and raw provider errors never escape", async () => {
  const rpc = createCanonicalActionRpc(
    {
      rpc: () =>
        Promise.resolve({
          data: { executionRequest: { userId: id, id } },
          error: null,
        }),
    },
    user,
    id,
  );
  await denied(
    rpc("load_canonical_action_execution_request", {
      p_execution_request_id: id,
    }),
    "action_request_not_owned",
  );
  const broken = createCanonicalActionRpc(
    { rpc: () => Promise.resolve({ data: null, error: "private fixture" }) },
    user,
    id,
  );
  await denied(
    broken("lookup_canonical_action_execution", args),
    "action_store_unavailable",
  );
});
