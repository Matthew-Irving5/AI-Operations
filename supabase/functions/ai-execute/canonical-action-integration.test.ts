import {
  dispatchCanonicalAction,
  type RegisteredAdapter,
} from "./canonical-action-dispatcher.ts";
import { createActionExecutionStore } from "../../../packages/manager-core/src/action-execution.ts";
Deno.test("canonical policy, claim and receipt suppress duplicate calls with the actual store", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const other = "22222222-2222-4222-8222-222222222222";
  const key = "approved-task";
  const now = "2026-12-01T00:00:00Z";
  const identity = {
    userId: id,
    requestId: other,
    correlationId: id,
    idempotencyKey: key,
    channel: "web_chat",
  };
  const request = {
    contractVersion: 1,
    id: other,
    userId: id,
    conversationId: id,
    sourceMessageId: id,
    actionId: id,
    workflowRunId: id,
    approvalId: other,
    interpretingManagerCode: "personal",
    authority: "agent_proposal",
    commandType: "google_task_create",
    commandVersion: 1,
    intent: "Synthetic",
    typedParameters: { title: "test" },
    targetType: "task",
    targetReference: null,
    scope: "task",
    mechanism: "provider_api",
    requiredCapability: "reminder_write",
    idempotencyKey: key,
    status: "queued",
    attemptCount: 0,
    dependency: null,
    resultReference: null,
    errorCode: null,
    redactedError: null,
    correlationId: id,
    createdAt: now,
    startedAt: null,
    completedAt: null,
    cancelledAt: null,
  };
  const ctx = {
    executionRequest: structuredClone(request),
    request: {
      executionMode: "execute",
      actionType: request.commandType,
      channel: "web_chat",
      riskClass: "low",
      approvalState: "approved",
    },
    capabilities: [{
      capabilityCode: "reminder_write",
      permissions: ["write", "execute"],
    }],
    freshWebAal2: false,
    standingPolicyPreauthorized: false,
  };

  let saved: Record<string, unknown> | null = null;
  let calls = 0;
  const client = {
    rpc(name: string, args: Record<string, unknown>) {
      let data: unknown;
      switch (name) {
        case "load_canonical_action_execution_request":
          data = ctx;
          break;
        case "lookup_canonical_action_execution":
          data = saved
            ? { kind: "replay", receipt: saved }
            : { kind: "missing" };
          break;
        case "record_canonical_action_policy_decision":
          data = true;
          break;
        case "claim_canonical_action_execution":
          data = { kind: "claimed", claimToken: id, attempt: 1 };
          break;
        case "complete_canonical_action_execution":
          saved = { ...args.p_receipt as object, id, createdAt: now };
          data = { kind: "persisted", receipt: saved };
          break;
        default:
          throw Error("unexpected");
      }
      return Promise.resolve({ data, error: null });
    },
  };
  const adapter: RegisteredAdapter = {
    capability: "reminder_write",
    accepts: (p) => p.title === "test",
    execute: () => {
      calls++;
      return Promise.resolve({ kind: "succeeded", resultReference: id });
    },
  };
  const dispatch = () =>
    dispatchCanonicalAction(
      { ...identity, runId: id },
      client,
      createActionExecutionStore,
      new Map([[request.commandType, adapter]]),
    );
  ctx.request.approvalState = "expired";
  if (await dispatch() !== "denied" || Number(calls) !== 0) {
    throw Error("approval");
  }
  ctx.request.approvalState = "approved";
  if (
    await dispatch() !== "succeeded" || await dispatch() !== "replay" ||
    calls !== 1
  ) throw Error("replay");
});
