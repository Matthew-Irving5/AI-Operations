import { z } from "npm:zod@4.6.6";
import {
  type PlannerAction,
  plannerActionSchema,
  validatePlannerAction,
} from "../../../packages/contracts/src/planner-actions.ts";
import { writeClaimedPlannerAction } from "../_shared/google-planner-actions.ts";
import type {
  ActionRegistry,
  RegisteredAdapter,
} from "./canonical-action-dispatcher.ts";

type Port = {
  load(
    userId: string,
    requestId: string,
    operation: PlannerAction["operation"],
  ): Promise<{ context: unknown; credentials: unknown }>;
  rpc(
    name: "record_planner_evidence",
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: unknown }>;
  transport: typeof fetch;
};
export function plannerAdapters(port: Port): ActionRegistry {
  const registry = new Map<string, RegisteredAdapter>();
  for (const schema of plannerActionSchema.options) {
    const operation = schema.shape.operation.value;
    registry.set(operation, {
      capability: operation.startsWith("google_calendar_")
        ? "calendar_write"
        : "reminder_write",
      accepts(parameters) {
        return schema.safeParse(parameters).success;
      },
      async execute(
        { userId, requestId, parameters, idempotencyKey, claimToken },
      ) {
        if (!claimToken || parameters.idempotencyKey !== idempotencyKey) {
          return { kind: "failed" };
        }
        const trusted = await port.load(userId, requestId, operation);
        const action = validatePlannerAction(parameters, trusted.context);
        if (action.operation !== operation) return { kind: "failed" };
        const outcome = await writeClaimedPlannerAction(
          action,
          trusted.credentials,
          port.transport,
        );
        const saved = await port.rpc("record_planner_evidence", {
          p_user: userId,
          p_request: requestId,
          p_claim: claimToken,
          p_provider: outcome.providerId,
          p_outcome: outcome.kind,
        });
        if (saved.error) return { kind: "unknown" };
        const resultReference = z.uuid().parse(saved.data);
        if (outcome.kind === "succeeded") {
          return { kind: "succeeded", resultReference };
        }
        return outcome.kind === "failed"
          ? { kind: "failed" }
          : { kind: "unknown" };
      },
    });
  }
  return registry;
}
