// Edge bundle generation AI-266.
import { z } from "npm:zod@4.6.6";
import { authenticateWorker, workerService } from "../_shared/worker-auth.ts";
import { completedWorkerScanResponse } from "../_shared/worker-result-replay.ts";
import { workerInventorySchema } from "../_shared/worker-inventory.ts";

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
const bytes = (value: string) =>
  Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
const canonical = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value));

Deno.serve(async (request) => {
  const requestId = request.headers.get("x-request-id") ?? crypto.randomUUID();
  if (request.method !== "POST") {
    return json(
      { code: "method_not_allowed", stage: "result" },
      405,
      requestId,
    );
  }
  const body = await request.json().catch(() => null) as {
    deviceId?: string;
    scanId?: string;
    signatureB64?: string;
    inventory?: unknown;
  } | null;
  const inventory = workerInventorySchema.safeParse(body?.inventory);
  if (
    !body?.deviceId || !body.scanId || !body.signatureB64 || !inventory.success
  ) {
    return json({ code: "invalid_result", stage: "result" }, 400, requestId);
  }
  const auth = await authenticateWorker(request, body.deviceId);
  if ("code" in auth) {
    return json(
      { code: auth.code, stage: "result" },
      auth.code === "device_revoked" ? 403 : 401,
      requestId,
    );
  }
  const signaturePayload = {
    deviceId: body.deviceId,
    scanId: body.scanId,
    inventory: body.inventory,
  };
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      bytes(auth.device.public_key_b64),
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    if (
      !await crypto.subtle.verify(
        "Ed25519",
        key,
        bytes(body.signatureB64),
        canonical(signaturePayload),
      )
    ) {
      return json(
        { code: "result_signature_invalid", stage: "result" },
        403,
        requestId,
      );
    }
  } catch {
    return json(
      { code: "result_signature_invalid", stage: "result" },
      403,
      requestId,
    );
  }
  const { data, error } = await workerService.rpc("commit_worker_inventory", {
    p_device_id: auth.device.id,
    p_user_id: auth.device.user_id,
    p_scan_id: body.scanId,
    p_inventory: inventory.data,
    p_request_id: requestId,
  });
  if (error) {
    if (error.code === "23505") {
      return json(
        { code: "scan_result_conflict", stage: "result" },
        409,
        requestId,
      );
    }
    if (error.code === "42501") {
      return json(
        { code: "worker_unavailable", stage: "result" },
        403,
        requestId,
      );
    }
    if (error.code === "P0002") {
      return json(
        { code: "scan_unavailable", stage: "result" },
        404,
        requestId,
      );
    }
    return json(
      { code: "scan_completion_failed", stage: "result" },
      500,
      requestId,
    );
  }
  const result = z.discriminatedUnion("replayed", [
    z.strictObject({
      accepted: z.literal(0),
      verifiedAt: z.iso.datetime({ offset: true }).nullable(),
      replayed: z.literal(true),
    }),
    z.strictObject({
      accepted: z.literal(inventory.data.length),
      verifiedAt: z.iso.datetime({ offset: true }),
      replayed: z.literal(false),
    }),
  ]).safeParse(data);
  if (!result.success) {
    return json(
      { code: "invalid_scan_receipt", stage: "result" },
      502,
      requestId,
    );
  }
  if (result.data.replayed) {
    const replay = completedWorkerScanResponse({
      status: "complete",
      result_verified_at: result.data.verifiedAt,
    }, requestId);
    if (replay) return replay;
  }
  return json(
    {
      accepted: result.data.accepted,
      verifiedAt: result.data.verifiedAt,
      stage: "result",
    },
    200,
    requestId,
  );
});
