// Edge bundle generation AI-266.
import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import { archiveHealth, authorizedExport } from "./archive.ts";

const service = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
type Sample = {
  externalId: string;
  metric: string;
  observedAt: string;
  value: number;
  unit: string;
  deviceName?: string;
  deletedAt?: string;
  revision?: number;
};
type Payload = {
  idempotencyKey: string;
  collectedFrom: string;
  collectedTo: string;
  deviceName?: string;
  samples: Sample[];
};
const validSample = (sample: unknown): sample is Sample => {
  const value = sample as Sample;
  return !!value && typeof value.externalId === "string" &&
    value.externalId.length <= 200 &&
    typeof value.metric === "string" &&
    /^[a-z0-9_]{1,80}$/.test(value.metric) &&
    typeof value.observedAt === "string" &&
    !Number.isNaN(Date.parse(value.observedAt)) &&
    typeof value.value === "number" && Number.isFinite(value.value) &&
    typeof value.unit === "string" && value.unit.length <= 24 &&
    (value.revision === undefined ||
      Number.isInteger(value.revision) && value.revision > 0);
};

Deno.serve(async (request) => {
  if (request.method !== "POST") {
    return json({ code: "method_not_allowed" }, 405);
  }
  if (!authorizedExport(request, Deno.env.get("HEALTH_INGEST_SECRET"))) {
    return json({ code: "unauthorised" }, 401);
  }
  if (Number(request.headers.get("content-length") ?? 0) > 1_000_000) {
    return json({ code: "payload_too_large" }, 413);
  }
  const reader = request.body?.getReader();
  if (!reader) return json({ code: "invalid_payload" }, 400);
  let raw = "";
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  try {
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 1_000_000) {
        await reader.cancel();
        return json({ code: "payload_too_large" }, 413);
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
  } catch {
    return json({ code: "invalid_payload" }, 400);
  }
  let body: Payload | null;
  try {
    body = JSON.parse(raw) as Payload;
  } catch {
    return json({ code: "invalid_payload" }, 400);
  }
  if (
    !body?.idempotencyKey ||
    !/^[a-zA-Z0-9:_-]{8,128}$/.test(body.idempotencyKey) ||
    !Array.isArray(body.samples) || body.samples.length > 10_000 ||
    !body.samples.every(validSample) ||
    Number.isNaN(Date.parse(body.collectedFrom)) ||
    Number.isNaN(Date.parse(body.collectedTo))
  ) {
    return json({ code: "invalid_payload" }, 400);
  }
  const archiveUrl = Deno.env.get("HEALTH_ARCHIVE_GATEWAY_URL");
  const archiveSecret = Deno.env.get("HEALTH_ARCHIVE_GATEWAY_SECRET");
  if (!archiveUrl || !archiveSecret) {
    return json({ code: "archive_unconfigured" }, 503);
  }
  const user = await service.from("app_users").select("id").eq(
    "email",
    "matthewirving99@gmail.com",
  ).eq("is_allowed", true).maybeSingle();
  if (user.error || !user.data) {
    return json({ code: "allowed_user_missing" }, 503);
  }
  let receipt: Awaited<ReturnType<typeof archiveHealth>>;
  try {
    receipt = await archiveHealth(
      {
        project: Deno.env.get("SUPABASE_URL") ?? "",
        endpoint: archiveUrl,
        secret: archiveSecret,
      },
      user.data.id,
      raw,
      body.collectedTo,
    );
  } catch {
    return json({ code: "archive_unreachable" }, 502);
  }
  if (!receipt) return json({ code: "archive_failed" }, 502);
  const { data, error } = await service.rpc("commit_verified_health", {
    p_owner: user.data.id,
    p_raw: raw,
    p_receipt: receipt,
  });
  if (error?.code === "23505") return json({ code: "import_conflict" }, 409);
  if (error || !data || typeof data.importId !== "string") {
    return json({ code: "import_create_failed" }, 500);
  }
  return json({
    importId: data.importId,
    imported: data.imported === true,
    ...(data.replay === true
      ? { replay: true }
      : { samples: body.samples.length }),
  }, data.replay === true ? 200 : 201);
});
