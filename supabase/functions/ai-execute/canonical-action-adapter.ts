import { createActionExecutionStore } from "../../../packages/manager-core/src/action-execution.ts";
import { createCanonicalActionRpc } from "./canonical-action-store.ts";

/** One instance per authenticated dispatcher request. No provider authority. */
export function canonicalActionAdapter(
  ...binding: Parameters<typeof createCanonicalActionRpc>
) {
  return createActionExecutionStore(createCanonicalActionRpc(...binding));
}
