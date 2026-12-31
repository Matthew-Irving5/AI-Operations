import {
  dispatchCanonicalAction,
  type RegisteredAdapter,
} from "./canonical-action-dispatcher.ts";

Deno.test("only a matching claimed action reaches the adapter, uncertainty is never success", async () => {
  for (
    const mode of [
      "denied",
      "expired",
      "replay",
      "in_progress",
      "cancelled",
      "wrong_run",
      "wrong_capability",
      "unsupported",
      "disallowed",
      "success",
      "timeout",
      "failure",
    ]
  ) {
    const who = {
      userId: crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      runId: crypto.randomUUID(),
      correlationId: crypto.randomUUID(),
      idempotencyKey: "synthetic-action",
      channel: "web_chat",
    };
    let calls = 0;
    const receipts: unknown[] = [];
    const client = {
      rpc: () =>
        Promise.resolve({
          data: {
            executionRequest: {
              id: who.requestId,
              userId: who.userId,
              workflowRunId: mode === "wrong_run"
                ? crypto.randomUUID()
                : who.runId,
              commandType: "google_task_create",
              commandVersion: 1,
              requiredCapability: "reminder_write",
              status: mode === "cancelled" ? "cancelled" : "queued",
              cancelledAt: null,
              typedParameters: { title: "Test" },
            },
          },
          error: null,
        }),
    };
    const adapter: RegisteredAdapter = {
      capability: mode === "wrong_capability" ? "other" : "reminder_write",
      accepts: () => mode !== "disallowed",
      execute: ({ idempotencyKey }) => {
        calls++;
        if (idempotencyKey !== who.idempotencyKey) throw Error("key");
        if (mode === "timeout") throw Error("private provider detail");
        return Promise.resolve(
          mode === "failure"
            ? { kind: "failed" }
            : { kind: "succeeded", resultReference: crypto.randomUUID() },
        );
      },
    };
    const state = await dispatchCanonicalAction(
      who,
      client,
      (rpc) => ({
        async prepare() {
          await rpc("load_canonical_action_execution_request", {
            p_execution_request_id: who.requestId,
          });
          return {
            kind: ["denied", "expired", "replay"].includes(mode)
              ? mode
              : "prepared",
          };
        },
        recordAttempt: () =>
          Promise.resolve({ kind: mode === "in_progress" ? mode : "claimed" }),
        recordReceipt: (value) => {
          receipts.push(value);
          return Promise.resolve({ kind: "persisted" });
        },
      }),
      new Map(mode === "unsupported" ? [] : [["google_task_create", adapter]]),
    );
    const expected = mode === "timeout"
      ? "waiting_for_dependency"
      : mode === "success"
      ? "succeeded"
      : mode === "failure"
      ? "failed"
      : null;
    if (
      calls !== Number(!!expected) || receipts.length !== calls ||
      (expected && state !== expected) ||
      JSON.stringify(receipts).includes("private provider")
    ) throw Error(mode);
  }
});
