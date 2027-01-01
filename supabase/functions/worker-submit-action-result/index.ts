// Edge bundle generation AI-266.
import { authenticateWorker, workerService } from "../_shared/worker-auth.ts";

const service = workerService;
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
    return json(
      { code: "method_not_allowed", stage: "action_result" },
      405,
      requestId,
    );
  }
  const body = await request.json().catch(() => null) as
    | {
      deviceId?: string;
      manifestId?: string;
      success?: boolean;
      detail?: string;
    }
    | null;
  if (
    !body?.deviceId || !body.manifestId || typeof body.success !== "boolean" ||
    (body.detail !== undefined && typeof body.detail !== "string")
  ) {
    return json(
      { code: "invalid_action_result", stage: "action_result" },
      400,
      requestId,
    );
  }
  const auth = await authenticateWorker(request, body.deviceId);
  if ("code" in auth) {
    return json(
      { code: auth.code, stage: "action_result" },
      auth.code === "device_revoked" ? 403 : 401,
      requestId,
    );
  }
  if (
    body.success &&
    !/^approved_(move|rename|quarantine|purge_quarantine|restore)$/.test(
      body.detail ?? "",
    )
  ) {
    return json(
      { code: "verification_required", stage: "action_result" },
      400,
      requestId,
    );
  }
  const outcome = body.success
    ? body.detail!
    : body.detail === "inventory_unconfirmed" ||
        body.detail === "manifest_reconciliation_required"
    ? "partial"
    : "denied";
  const result = await service.rpc("record_worker_file_receipt", {
    p_device: auth.device.id,
    p_manifest: body.manifestId,
    p_outcome: outcome,
  });
  if (result.error || !result.data) {
    return json(
      { code: "manifest_unavailable", stage: "action_result" },
      409,
      requestId,
    );
  }
  return json(
    { accepted: true, receipt: result.data, stage: "action_result" },
    200,
    requestId,
  );
});
