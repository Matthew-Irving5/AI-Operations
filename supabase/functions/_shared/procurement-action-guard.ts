// Procurement research never authorizes an executable action.
export function allowsWebhookActions(
  workflow: unknown,
  actions: readonly { type: string }[],
  allowedTypes: readonly string[],
): boolean {
  if (workflow === "procurement-on-demand-research") {
    return actions.length === 0;
  }
  return actions.every((action) => allowedTypes.includes(action.type));
}
