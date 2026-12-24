import { z } from "https://esm.sh/zod@4.6.6";
import { confirmedSelection } from "./selection-result.ts";

const sourceId = z.string().min(1).max(320).refine(
  (value) =>
    [...value].every((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code >= 0x20 && code !== 0x7f;
    }),
  "source id contains control characters",
);
const selection = z.array(sourceId).max(100).refine(
  (values) => new Set(values).size === values.length,
  "duplicate source id",
);
const inputSchema = z.object({
  connectionId: z.string().uuid(),
  mfaGateId: z.string().uuid(),
  selected_calendar_ids: selection,
  selected_drive_file_ids: selection,
}).strict();

type Caller = { user: { id: string } };
type SelectionInput = z.infer<typeof inputSchema>;
type Dependencies<T extends Caller> = {
  authenticate: (request: Request) => Promise<T | null>;
  rateAllowed: (userId: string) => Promise<boolean>;
  ownedConnection: (
    connectionId: string,
    userId: string,
  ) => Promise<{ account_role: string } | null>;
  update: (
    caller: T,
    input: SelectionInput,
  ) => PromiseLike<{ data: unknown; error: unknown }>;
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });

// Authentication resolves the caller's AAL2 identity. The RPC independently
// consumes the fresh MFA gate under that caller's JWT.
export async function handleGoogleSourceSelection<T extends Caller>(
  request: Request,
  deps: Dependencies<T>,
): Promise<Response> {
  const caller = await deps.authenticate(request);
  if (!caller) return json({ code: "aal2_required" }, 403);
  if (!await deps.rateAllowed(caller.user.id)) {
    return json({ code: "rate_limited" }, 429);
  }
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ code: "invalid_request" }, 400);
  const input = parsed.data;
  const connection = await deps.ownedConnection(
    input.connectionId,
    caller.user.id,
  );
  if (!connection) return json({ code: "connection_unavailable" }, 404);
  if (connection.account_role !== "personal_data_source") {
    return json({ code: "connection_role_forbidden" }, 403);
  }
  const updated = await deps.update(caller, input);
  if (updated.error) {
    return json({ code: "connection_scope_change_failed" }, 500);
  }
  const outcome: unknown = Array.isArray(updated.data)
    ? updated.data[0]
    : updated.data;
  const gateCode = typeof outcome === "object" && outcome !== null &&
      "code" in outcome
    ? outcome.code
    : undefined;
  if (gateCode === "connection_unavailable") {
    return json({ code: gateCode }, 404);
  }
  if (
    gateCode === "invalid_source_selection" || gateCode === "invalid_mfa_gate"
  ) {
    return json({ code: gateCode }, 400);
  }
  if (
    gateCode === "fresh_mfa_required" || gateCode === "mfa_gate_wrong_user" ||
    gateCode === "mfa_gate_invalid_action" || gateCode === "mfa_gate_expired" ||
    gateCode === "mfa_gate_replayed"
  ) return json({ code: gateCode }, 403);
  const configuration = confirmedSelection(outcome, input.connectionId, input);
  if (!configuration) {
    return json({ code: "connection_scope_change_failed" }, 500);
  }
  return json({ connectionId: input.connectionId, configuration });
}
