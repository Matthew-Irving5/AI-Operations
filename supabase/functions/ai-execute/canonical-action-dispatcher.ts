import { z } from "npm:zod@4.6.6";
import { createCanonicalActionRpc } from "./canonical-action-store.ts";
type Client = Parameters<typeof createCanonicalActionRpc>[0];
type Rpc = ReturnType<typeof createCanonicalActionRpc>;
type Step = { kind: string };
type Store = {
  prepare(identity: unknown): Promise<Step>;
  recordAttempt(): Promise<Step>;
  recordReceipt(input: unknown): Promise<Step>;
};
const id = z.uuid();
const binding = z.strictObject({
  runId: id,
  userId: id,
  requestId: id,
  correlationId: id,
  idempotencyKey: z.string().min(8).max(255),
  channel: z.string(),
});
const projected = z.object({
  executionRequest: z.object({
    id,
    userId: id,
    workflowRunId: id,
    commandType: z.string(),
    commandVersion: z.literal(1),
    requiredCapability: z.string(),
    status: z.literal("queued"),
    cancelledAt: z.null(),
    typedParameters: z.record(z.string(), z.unknown()),
  }),
});
const result = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("succeeded"), resultReference: id }),
  z.strictObject({ kind: z.literal("failed") }),
  z.strictObject({ kind: z.literal("unknown") }),
]);
export type RegisteredAdapter = {
  capability: string;
  accepts(parameters: Readonly<Record<string, unknown>>): boolean;
  execute(
    input: {
      claimToken: string | null;
      userId: string;
      parameters: Readonly<Record<string, unknown>>;
      idempotencyKey: string;
      requestId: string;
    },
  ): Promise<z.infer<typeof result>>;
};
export type ActionRegistry = ReadonlyMap<string, RegisteredAdapter>;

// The bound store loads the authoritative parameters, checks policy and atomically claims.
// Never use a second, independently fetched payload for the provider call.
export async function dispatchCanonicalAction(
  raw: unknown,
  client: Client,
  createStore: (rpc: Rpc) => Store,
  registry: ActionRegistry,
) {
  const who = binding.parse(raw);
  const { runId, ...identity } = who;
  const rpc = createCanonicalActionRpc(client, who.userId, who.requestId);
  let loaded: unknown;
  let claimToken: string | null = null;
  const store = createStore(async (name, args) => {
    const value = await rpc(name, args);
    if (name === "load_canonical_action_execution_request") {
      loaded = structuredClone(value);
    }
    if (name === "claim_canonical_action_execution") {
      const claim = z.object({
        kind: z.literal("claimed"),
        claimToken: id,
        attempt: z.literal(1),
      }).safeParse(value);
      if (claim.success) claimToken = claim.data.claimToken;
    }
    return value;
  });
  const prepared = await store.prepare(identity);
  if (prepared.kind !== "prepared") return prepared.kind;
  const data = projected.safeParse(loaded);
  if (!data.success || data.data.executionRequest.workflowRunId !== runId) {
    return "denied";
  }
  const request = data.data.executionRequest;
  const adapter = registry.get(request.commandType);
  if (
    !adapter || adapter.capability !== request.requiredCapability ||
    !adapter.accepts(structuredClone(request.typedParameters))
  ) return "denied";
  const claim = await store.recordAttempt();
  if (claim.kind !== "claimed") return claim.kind;
  let outcome: z.infer<typeof result>;
  try {
    outcome = result.parse(
      await adapter.execute({
        userId: who.userId,
        claimToken,
        parameters: request.typedParameters,
        idempotencyKey: who.idempotencyKey,
        requestId: who.requestId,
      }),
    );
  } catch {
    outcome = { kind: "unknown" };
  }
  const receipt = outcome.kind === "succeeded"
    ? {
      kind: "succeeded",
      summary: "Adapter confirmed the operation.",
      resultReference: outcome.resultReference,
      errorCode: null,
    }
    : outcome.kind === "failed"
    ? {
      kind: "failed",
      summary: "Adapter confirmed failure.",
      resultReference: null,
      errorCode: "adapter_failed",
    }
    : {
      kind: "waiting_for_dependency",
      summary: "Reconcile provider state before retrying.",
      resultReference: null,
      errorCode: "adapter_outcome_unknown",
    };
  const recorded = await store.recordReceipt(receipt);
  return recorded.kind === "persisted" ? receipt.kind : recorded.kind;
}
