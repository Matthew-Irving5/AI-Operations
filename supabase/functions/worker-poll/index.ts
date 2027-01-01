// Edge bundle generation AI-266.
import {
  approvedWorkerPlan,
  purgeEligible,
} from "../_shared/worker-manifest.ts";
import { authenticateWorker, workerService } from "../_shared/worker-auth.ts";
import { workerScanContextSchema } from "../_shared/worker-scan-context.ts";
import {
  assessWorkerCompatibility,
  MINIMUM_WORKER_VERSION,
  WORKER_CAPABILITIES,
  workerPollSchema,
} from "../_shared/worker-protocol.ts";

const json = (
  body: unknown,
  status = 200,
  requestId: string = crypto.randomUUID(),
) =>
  new Response(
    JSON.stringify({ ...(body as Record<string, unknown>), requestId }),
    {
      status,
      headers: {
        "content-type": "application/json",
        "x-request-id": requestId,
      },
    },
  );

Deno.serve(async (request) => {
  const requestId = request.headers.get("x-request-id") ?? crypto.randomUUID();
  if (request.method !== "POST") {
    return json({ code: "method_not_allowed", stage: "poll" }, 405, requestId);
  }
  const parsed = workerPollSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return json(
      {
        code: "worker_protocol_invalid",
        stage: "worker_compatibility",
        expectedVersion: MINIMUM_WORKER_VERSION,
        expectedCapabilities: [WORKER_CAPABILITIES.inventory],
      },
      400,
      requestId,
    );
  }
  const report = parsed.data;
  const auth = await authenticateWorker(request, report.deviceId);
  if ("code" in auth) {
    return json(
      { code: auth.code, stage: "poll" },
      auth.code === "device_revoked" ? 403 : 401,
      requestId,
    );
  }
  if (
    auth.device.state !== "active" || auth.device.desired_state !== "active"
  ) {
    return json(
      { code: "worker_not_active", stage: "poll", state: auth.device.state },
      409,
      requestId,
    );
  }
  const compatibility = assessWorkerCompatibility(
    report.workerVersion,
    report.capabilities,
  );
  if (!compatibility.compatible) {
    return json(
      {
        code: compatibility.code,
        stage: "worker_compatibility",
        expectedVersion: compatibility.minimumVersion,
        actualVersion: compatibility.actualVersion,
        expectedCapabilities: compatibility.requiredCapabilities,
        actualCapabilities: compatibility.actualCapabilities,
      },
      426,
      requestId,
    );
  }
  const { error: pollStampError } = await workerService.from("worker_devices")
    .update({ last_poll_at: new Date().toISOString(), observed_mode: "active" })
    .eq("id", auth.device.id)
    .eq("state", "active")
    .eq("desired_state", "active");
  if (pollStampError) {
    return json(
      { code: "poll_state_update_failed", stage: "poll" },
      500,
      requestId,
    );
  }
  const scan = await workerService.from("digital_scans").select(
    "id,scan_kind,approved_roots,run_id",
  ).eq("device_id", auth.device.id).in("status", [
    "queued",
    "waiting_for_device",
  ])
    .order("created_at").limit(1).maybeSingle();
  if (scan.data) {
    let scanContext;
    if (scan.data.run_id) {
      const run = await workerService.from("workflow_runs").select(
        "correlation_id",
      )
        .eq("id", scan.data.run_id).eq("user_id", auth.device.user_id)
        .maybeSingle();
      const context = workerScanContextSchema.safeParse({
        version: 1,
        deviceId: auth.device.id,
        scanId: scan.data.id,
        runId: scan.data.run_id,
        correlationId: run.data?.correlation_id,
      });
      if (run.error || !context.success) {
        return json(
          { code: "scan_context_unavailable", stage: "poll" },
          500,
          requestId,
        );
      }
      scanContext = context.data;
    }
    const updated = await workerService.from("digital_scans").update({
      status: "running",
      progress: 1,
      started_at: new Date().toISOString(),
    }).eq("id", scan.data.id).in("status", ["queued", "waiting_for_device"])
      .select("id,scan_kind,approved_roots").maybeSingle();
    if (updated.data) {
      return json(
        { scan: updated.data, scanContext, manifest: null, stage: "poll" },
        200,
        requestId,
      );
    }
  }
  const manifest = report.capabilities.includes(
      WORKER_CAPABILITIES.signedFileActions,
    )
    ? await workerService.from("worker_action_manifests").select(
      "id,plan_id,payload,signature_b64,expires_at,digital_plans!inner(status,user_id,device_id,payload)",
    ).eq("digital_plans.status", "approved").eq(
      "digital_plans.user_id",
      auth.device.user_id,
    ).eq("digital_plans.device_id", auth.device.id).eq(
      "device_id",
      auth.device.id,
    ).is("consumed_at", null).gt(
      "expires_at",
      new Date().toISOString(),
    ).order("created_at").limit(1).maybeSingle()
    : { data: null, error: null };
  if (manifest.data) {
    const row = manifest.data;
    const signed = row.payload;
    const plan = Array.isArray(row.digital_plans)
      ? row.digital_plans[0]
      : row.digital_plans;
    if (
      !plan || signed?.version !== 1 || signed?.manifest_id !== row.id ||
      signed?.plan_id !== row.plan_id || signed?.device_id !== auth.device.id
    ) {
      return json(
        { code: "manifest_scope_invalid", stage: "poll" },
        409,
        requestId,
      );
    }
    const current = await workerService.rpc("worker_manifest_authority", {
      p_user: auth.device.user_id,
      p_device: auth.device.id,
      p_request: signed.execution_id,
    });
    const allowed = approvedWorkerPlan(
      { planId: row.plan_id, deviceId: auth.device.id, actions: plan.payload },
      current.data,
      Date.now(),
    );
    if (!allowed || allowed.approval_id !== signed.approval_id) {
      return json(
        { code: "manifest_authority_invalid", stage: "poll" },
        409,
        requestId,
      );
    }
    const purge = allowed.actions[0];
    if (
      (signed.action === "purge_quarantine" ||
        purge?.action === "purge_quarantine") &&
      (purge?.action !== "purge_quarantine" || signed.action !== purge.action ||
        signed.quarantine_manifest_id !== purge.quarantine_manifest_id ||
        signed.precondition?.sha256 !== purge.precondition.sha256 ||
        signed.precondition?.modified_at_ns !==
          purge.precondition.modified_at_ns)
    ) {
      return json({ code: "purge_binding_invalid" }, 403, requestId);
    }
    if (
      !await purgeEligible(
        allowed,
        () => Promise.resolve(current.data?.retained),
        Date.now(),
      )
    ) return json({ code: "purge_authority_invalid" }, 403, requestId);
  }
  return manifest.error
    ? json({ code: "poll_failed", stage: "poll" }, 500, requestId)
    : json(
      {
        scan: null,
        manifest: manifest.data
          ? {
            id: manifest.data.id,
            payload: manifest.data.payload,
            signature_b64: manifest.data.signature_b64,
            expires_at: manifest.data.expires_at,
          }
          : null,
        stage: "poll",
      },
      200,
      requestId,
    );
});
