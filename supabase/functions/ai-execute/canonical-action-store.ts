import { z } from "npm:zod@4.6.6";

const uuid = z.uuid();
const key = z.string().min(8).max(255);
const fingerprint = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const bound = z.strictObject({
  p_execution_request_id: uuid,
  p_user_id: uuid,
  p_idempotency_key: key,
  p_request_fingerprint: fingerprint,
});
const methods = {
  load_canonical_action_execution_request: z.strictObject({
    p_execution_request_id: uuid,
  }),
  lookup_canonical_action_execution: bound,
  record_canonical_action_policy_decision: bound.extend({
    p_policy_decision: z.strictObject({
      contractVersion: z.literal(1),
      decision: z.enum([
        "allow",
        "deny",
        "approval_required",
        "reauth_required",
      ]),
      reason: z.string().regex(/^[a-z_]{1,80}$/),
      freshWebAal2Required: z.boolean(),
    }),
  }),
  claim_canonical_action_execution: bound,
  complete_canonical_action_execution: bound.extend({
    p_claim_token: uuid,
    p_receipt: z.record(z.string(), z.unknown()),
  }),
};
type Method = keyof typeof methods;
type TrustedClient = {
  rpc(
    name: Method,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: unknown }>;
};

// Bind once to the verified principal and server-selected request, never to
// service-role identities or RPC names supplied by a request body.
export function createCanonicalActionRpc(
  client: TrustedClient,
  principalId: string,
  requestId: string,
) {
  uuid.parse(principalId);
  uuid.parse(requestId);
  return async (
    name: Method,
    args: Record<string, unknown>,
  ): Promise<unknown> => {
    if (!Object.hasOwn(methods, name)) throw new Error("action_rpc_forbidden");
    const parsed = methods[name].safeParse(args);
    if (
      !parsed.success || parsed.data.p_execution_request_id !== requestId ||
      ("p_user_id" in parsed.data && parsed.data.p_user_id !== principalId)
    ) throw new Error("action_rpc_identity_invalid");
    let result;
    try {
      result = await client.rpc(name, parsed.data);
    } catch {
      throw new Error("action_store_unavailable");
    }
    if (result.error) throw new Error("action_store_unavailable");
    if (name === "load_canonical_action_execution_request") {
      const owner = z.object({
        executionRequest: z.object({
          userId: z.literal(principalId),
          id: z.literal(requestId),
        }),
      });
      if (!owner.safeParse(result.data).success) {
        throw new Error("action_request_not_owned");
      }
    }
    return result.data;
  };
}
