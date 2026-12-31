import {
  approvedWorkerPlan,
  manifestId,
  recentTotp,
} from "./worker-manifest.ts";
const now = Date.parse("2026-12-29T10:00:00Z");
const plan = {
  planId: crypto.randomUUID(),
  deviceId: crypto.randomUUID(),
  actions: [{
    action: "move",
    source: "source",
    destination: "target",
    precondition: {
      sha256: "a".repeat(64),
      modified_at_ns: "1798538400000000123",
    },
  }],
};
const request = {
  id: crypto.randomUUID(),
  approval_id: crypto.randomUUID(),
  command_type: "local_worker_manifest_mutation",
  channel: "web_chat",
  required_capability: "windows_worker_mutation",
  authority: "agent_proposal",
  status: "queued",
  mechanism: "worker",
  typed_parameters: plan,
  approvals: {
    decision: "approved",
    required_aal: "aal2",
    expires_at: new Date(now + 60000).toISOString(),
  },
  actions: {
    status: "queued",
    approval_state: "approved",
    proposed_payload: plan,
  },
};
Deno.test("worker manifests require current matching canonical authority", () => {
  const ok = approvedWorkerPlan(plan, request, now);
  if (
    !ok || ok.expires_at !== request.approvals.expires_at ||
    ok.actions[0]?.precondition.modified_at_ns !== "1798538400000000123"
  ) throw Error("authority");
  for (
    const patch of [
      { channel: "gmail" },
      { status: "cancelled" },
      { approval_id: null },
      { mechanism: "provider_api" },
      { typed_parameters: { ...plan, deviceId: crypto.randomUUID() } },
      { approvals: { ...request.approvals, decision: "rejected" } },
      { actions: { ...request.actions, approval_state: "expired" } },
    ]
  ) {
    if (approvedWorkerPlan(plan, { ...request, ...patch }, now)) {
      throw Error("authority drift");
    }
  }
  if (approvedWorkerPlan(plan, request, now + 60000)) throw Error("expired");
});
Deno.test("worker disallows signed field injection and purge even on matching requests", () => {
  for (
    const patch of [
      { action: "purge_quarantine" },
      { manifest_id: crypto.randomUUID() },
      { expires_at: "2099" },
      { command: "test" },
    ]
  ) {
    const altered = { ...plan, actions: [{ ...plan.actions[0], ...patch }] };
    if (
      approvedWorkerPlan(altered, {
        ...request,
        typed_parameters: altered,
        actions: { ...request.actions, proposed_payload: altered },
      }, now)
    ) throw Error("injection");
  }
});
Deno.test("worker retries use the same row key and MFA rejects future or stale proofs", async () => {
  const first = await manifestId(plan.planId, 0);
  if (
    first !== await manifestId(plan.planId, 0) ||
    first === await manifestId(plan.planId, 1)
  ) throw Error("replay");
  for (const age of [0, 60, 61, -1]) {
    const jwt = "fixture." +
      btoa(
        JSON.stringify({
          amr: [{ method: "totp", timestamp: now / 1000 - age }],
        }),
      ) + ".fixture";
    if (recentTotp(jwt, now) !== (age >= 0 && age <= 60)) {
      throw Error("freshness");
    }
  }
});
