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
const purge = z.strictObject({
  action: z.literal("purge_quarantine"),
  quarantine_manifest_id: id,
  precondition: action.shape.precondition,
});
const plan = z.strictObject({
  planId: id,
  deviceId: id,
  actions: z.union([z.array(action).min(1).max(100), z.tuple([purge])]),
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
    decided_at: z.iso.datetime({ offset: true }).nullish(),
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
  const item = expected.data.actions[0];
  if (
    item?.action === "purge_quarantine" &&
    (!a.approvals.decided_at || Date.parse(a.approvals.decided_at) > now ||
      now - Date.parse(a.approvals.decided_at) > 300000)
  ) return null;
  const expiry = Math.min(
    Date.parse(a.approvals.expires_at),
    now + 300000,
    item?.action === "purge_quarantine"
      ? Date.parse(a.approvals.decided_at!) + 300000
      : Infinity,
  );
  if (expiry <= now) return null;
  return {
    actions: expected.data.actions,
    decidedAt: a.approvals.decided_at,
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

export async function purgeEligible(
  approved: NonNullable<ReturnType<typeof approvedWorkerPlan>>,
  lookup: (id: string) => PromiseLike<unknown>,
  now: number,
) {
  const item = approved.actions[0];
  if (item?.action !== "purge_quarantine") return true;
  const record = z.object({
    purge_after: z.iso.datetime({ offset: true }),
    sha256: z.string(),
    restored_at: z.null(),
    purged_at: z.null(),
    worker_action_manifests: z.object({
      payload: z.object({
        approval_id: id,
        action: z.literal("quarantine"),
        precondition: action.shape.precondition,
      }),
      execution_result: z.object({
        inventoryVerified: z.literal(true),
        success: z.literal(true),
      }),
    }),
  }).safeParse(await lookup(item.quarantine_manifest_id));
  if (!record.success || !approved.decidedAt) return false;
  const q = record.data;
  const prior = q.worker_action_manifests.payload;
  return Date.parse(q.purge_after) <= Date.parse(approved.decidedAt) &&
    Date.parse(q.purge_after) <= now &&
    prior.approval_id !== approved.approval_id &&
    q.sha256 === item.precondition.sha256 &&
    prior.precondition.sha256 === q.sha256 &&
    prior.precondition.modified_at_ns === item.precondition.modified_at_ns;
}
