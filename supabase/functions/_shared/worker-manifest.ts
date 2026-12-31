import { z } from "npm:zod@4.6.6";
const id = z.uuid();
const action = z.strictObject({
  action: z.enum(["move", "rename", "quarantine", "restore"]),
  source: z.string().min(1).max(32767),
  destination: z.string().min(1).max(32767),
  precondition: z.strictObject({
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    modified_at_ns: z.string().regex(/^[0-9]{1,19}$/),
  }),
});
const plan = z.strictObject({
  planId: id,
  deviceId: id,
  actions: z.array(action).min(1).max(100),
});
const authority = z.object({
  id,
  approval_id: id,
  command_type: z.literal("local_worker_manifest_mutation"),
  channel: z.literal("web_chat"),
  required_capability: z.literal("windows_worker_mutation"),
  authority: z.literal("agent_proposal"),
  status: z.literal("queued"),
  mechanism: z.literal("worker"),
  typed_parameters: plan,
  approvals: z.object({
    decision: z.literal("approved"),
    required_aal: z.literal("aal2"),
    expires_at: z.iso.datetime({ offset: true }),
  }),
  actions: z.object({
    status: z.literal("queued"),
    approval_state: z.literal("approved"),
    proposed_payload: plan,
  }),
});

// Only call after getAal2Identity has verified this token with Auth.
export function recentTotp(jwt: string, now: number) {
  try {
    const part = jwt.split(".")[1]!.replaceAll("-", "+").replaceAll("_", "/");
    const claims = JSON.parse(
      atob(part.padEnd(Math.ceil(part.length / 4) * 4, "=")),
    );
    return z.array(
      z.object({ method: z.string(), timestamp: z.number().int() }),
    ).parse(claims.amr)
      .some((p) =>
        p.method === "totp" && p.timestamp * 1000 <= now &&
        now - p.timestamp * 1000 <= 60000
      );
  } catch {
    return false;
  }
}

export function approvedWorkerPlan(
  input: unknown,
  request: unknown,
  now: number,
) {
  const expected = plan.safeParse(input);
  const trusted = authority.safeParse(request);
  if (!expected.success || !trusted.success) return null;
  const a = trusted.data;
  const payload = JSON.stringify(expected.data);
  if (
    payload !== JSON.stringify(a.typed_parameters) ||
    payload !== JSON.stringify(a.actions.proposed_payload)
  ) return null;
  const expiry = Math.min(Date.parse(a.approvals.expires_at), now + 300000);
  if (expiry <= now) return null;
  return {
    actions: expected.data.actions,
    approval_id: a.approval_id,
    execution_id: a.id,
    expires_at: new Date(expiry).toISOString(),
  };
}

export async function manifestId(planId: string, index: number) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(planId + ":" + index),
  );
  const hex = Array.from(
    new Uint8Array(digest),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    "8" + hex.slice(13, 16),
    "8" + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join("-");
}

export const workerAuthorityFields =
  "id,approval_id,command_type,channel,required_capability,authority,status,mechanism,typed_parameters,approvals!inner(decision,required_aal,expires_at),actions!inner(status,approval_state,proposed_payload)";
