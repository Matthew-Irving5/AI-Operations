import {
  type ArchiveGatewayRequest,
  matchesArchiveGatewayResult,
} from "./archive-gateway-contract.ts";

export async function uploadSource(
  config: { project: string; endpoint: string; secret: string },
  input: {
    domain: ArchiveGatewayRequest["domain"];
    userId: string;
    day: string;
    sha256: string;
    text: string;
  },
  send: typeof fetch = fetch,
) {
  const { project, endpoint, secret } = config;
  const { domain, userId, day, sha256, text } = input;
  const environment = project === "https://jqtssfrfocnibffdkqch.supabase.co"
    ? "staging"
    : project === "https://epmgvknrydadzitzupzx.supabase.co"
    ? "production"
    : null;
  const origin = "https://ai-operations-" + environment +
    ".ai-operations.workers.dev";
  const finance = domain === "finance";
  const bytes = new TextEncoder().encode(text);
  if (
    !environment || !secret ||
    !(endpoint === origin + "/api/archive/upload" ||
      (finance && endpoint === origin + "/api/internal/finance-archive")) ||
    bytes.byteLength === 0 || bytes.byteLength > 1_000_000 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !/^[a-f0-9]{64}$/.test(sha256) ||
    !/^([a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/i
      .test(userId)
  ) return null;
  const filename = finance ? "statement.csv" : "export.json";
  const mimeType = finance ? "text/csv" : "application/json";
  // Stable source identity even when an upload acknowledgement is lost. Never use a personal filename.
  const objectId = [
    sha256.slice(0, 8),
    sha256.slice(8, 12),
    "5" + sha256.slice(13, 16),
    "8" + sha256.slice(17, 20),
    sha256.slice(20, 32),
  ].join("-");
  const key = [
    environment === "production" ? "prod" : "staging",
    userId,
    domain,
    day.replaceAll("-", "/"),
    finance ? "statement" : "raw-health-export",
    sha256.slice(0, 2),
    objectId + "-" + filename,
  ].join("/");
  const expected: ArchiveGatewayRequest = {
    domain,
    userId,
    sha256,
    bytes: bytes.byteLength,
    mimeType,
    filename,
    key,
  };
  const response = await send(endpoint, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    headers: {
      "content-type": mimeType,
      "x-archive-domain": domain,
      "x-archive-secret": secret,
      "x-content-sha256": sha256,
      "x-file-name": filename,
      "x-user-id": userId,
      "x-archive-bytes": String(bytes.byteLength),
      "x-archive-key": key,
    },
    body: bytes,
  });
  if (!response.ok) return null;
  const ack: unknown = await response.json().catch(() => null);
  return matchesArchiveGatewayResult(ack, expected) ? ack : null;
}
