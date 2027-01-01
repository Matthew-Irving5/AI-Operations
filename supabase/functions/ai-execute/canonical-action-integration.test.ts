import { plannerAdapters } from "./planner-adapter.ts";
import {
  GOOGLE_ACCOUNT_EMAILS,
  GOOGLE_ROLE_SCOPES,
} from "../_shared/google-account-config.ts";
import {
  dispatchCanonicalAction,
  type RegisteredAdapter,
} from "./canonical-action-dispatcher.ts";
import { createActionExecutionStore } from "../../../packages/manager-core/src/action-execution.ts";
for (const mode of ["original", "planner", "timeout", "evidence_error"]) {
  Deno.test("canonical policy and replay " + mode, async () => {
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
    const action = {
      operation: "google_task_create",
      requestId: id,
      idempotencyKey: key,
      timezone: "Europe/London",
      resourceId: "list",
      providerObjectId: null,
      before: null,
      after: { title: "test", completed: false, dueAt: null },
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
      typedParameters: mode === "original" ? { title: "test" } : action,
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
    let evidence = 0;
    const registry = plannerAdapters({
      load: () =>
        Promise.resolve({
          context: {
            policy: {
              contractVersion: 1,
              actionType: action.operation,
              managerCode: "personal",
              capabilities: ["reminder_write"],
              permissions: ["write", "execute"],
              riskClass: "low",
              authority: "agent_proposal",
              approvalState: "approved",
              channel: "web_chat",
              preauthorisedActions: [],
              gmailAuthorityVerified: false,
              gmailAllowedActions: [],
              freshAal2: false,
            },
            approvedAction: action,
            selectedCalendarIds: [],
            selectedTaskListIds: ["list"],
            events: [],
            minimumBufferMinutes: 0,
            now,
            approvalExpiresAt: "2035-01-01T00:00:00Z",
          },
          credentials: {
            role: "personal_data_source",
            email: GOOGLE_ACCOUNT_EMAILS.personal_data_source,
            scopes: GOOGLE_ROLE_SCOPES.personal_data_source,
            token: "fixture",
            connected: true,
            selected: ["list"],
          },
        }),
      transport: (_url, init) => {
        if (init?.method === "POST") calls++;
        if (mode === "timeout") throw Error("timeout");
        return Promise.resolve(
          Response.json({
            id: "provider",
            title: "test",
            etag: "v1",
            status: "needsAction",
          }),
        );
      },
      rpc: (_name, args) => {
        if (
          args.p_claim !== id || args.p_request !== other ||
          args.p_user !== id ||
          args.p_provider !== (mode === "timeout" ? null : "provider")
        ) throw Error("unbound");
        evidence++;
        return Promise.resolve({
          data: id,
          error: mode === "evidence_error" ? "unavailable" : null,
        });
      },
    });
    const dispatch = () =>
      dispatchCanonicalAction(
        { ...identity, runId: id },
        client,
        createActionExecutionStore,
        mode === "original"
          ? new Map([[request.commandType, adapter]])
          : registry,
      );
    ctx.request.approvalState = "expired";
    if (await dispatch() !== "denied" || Number(calls) !== 0) {
      throw Error("approval");
    }
    ctx.request.approvalState = "approved";
    if (
      await dispatch() !==
        (mode === "timeout" || mode === "evidence_error"
          ? "waiting_for_dependency"
          : "succeeded") ||
      await dispatch() !== "replay" ||
      calls !== 1 || evidence !== (mode === "original" ? 0 : 1)
    ) throw Error("replay");
  });
}
