import { uploadSource } from "../_shared/archive-producer.ts";
import { verifySharedSecret } from "../_shared/auth-contract.ts";

export function authorizedExport(request: Request, secret: string | undefined) {
  return verifySharedSecret(request, "x-health-ingest-secret", secret) &&
    ![
      "x-user-id",
      "x-mfa-gate",
      "x-mfa-action-gate",
      "x-mfa-gate-id",
      "x-owner-id",
    ].some((name) => request.headers.has(name));
}

export async function archiveHealth(
  config: Parameters<typeof uploadSource>[0],
  userId: string,
  raw: string,
  collectedTo: string,
  send: typeof fetch = fetch,
) {
  const payload: unknown = JSON.parse(raw);
  if (
    !payload || typeof payload !== "object" ||
    Object.keys(payload).some((key) =>
      /^(user_?id|owner_?id|mfa.*|gate_?id)$/i.test(key)
    )
  ) return null;
  const digest = Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw)),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
  return uploadSource(config, {
    domain: "health",
    userId,
    sha256: digest,
    text: raw,
    day: new Date(collectedTo).toISOString().slice(0, 10),
  }, send);
}
