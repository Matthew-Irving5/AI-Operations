/** Shared wire contract for authenticated archive gateway calls.
 * The secret is carried separately in the backend-only x-archive-secret header.
 * The HTTP body contains the exact bytes described by this request.
 */
export type ArchiveGatewayRequest = {
  domain: "finance" | "health";
  userId: string;
  sha256: string;
  bytes: number;
  mimeType: string;
  filename: string;
  /** Canonical key from an earlier acknowledgement, when available. */
  key?: string;
};

export type ArchiveGatewayResult =
  | {
    ok: true;
    key: string;
    userId: string;
    sha256: string;
    bytes: number;
    mimeType: string;
    replay: boolean;
  }
  | { ok: false; code: string; requestId: string };

/** Validate acknowledgements before linking provenance in either producer. */
export function matchesArchiveGatewayResult(
  value: unknown,
  request: ArchiveGatewayRequest,
): value is Extract<ArchiveGatewayResult, { ok: true }> {
  if (typeof value !== "object" || value === null) return false;
  const result = value as Record<string, unknown>;
  if (
    result.ok !== true ||
    typeof result.key !== "string" ||
    result.key.length > 1024 ||
    typeof result.replay !== "boolean" ||
    result.userId !== request.userId ||
    result.sha256 !== request.sha256 ||
    result.bytes !== request.bytes ||
    result.mimeType !== request.mimeType ||
    (request.key !== undefined && result.key !== request.key)
  ) return false;
  const parts = result.key.split("/");
  const name = parts[8] ?? "";
  const objectId = name.slice(0, 36);
  const safeFilename =
    request.filename.trim().replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) ||
    "statement.csv";
  const dateText = `${parts[3]}-${parts[4]}-${parts[5]}`;
  const date = new Date(`${dateText}T00:00:00Z`);
  return parts.length === 9 &&
    (parts[0] === "prod" || parts[0] === "staging") &&
    parts[1] === request.userId &&
    parts[2] === request.domain &&
    parts[6] ===
      (request.domain === "finance" ? "statement" : "raw-health-export") &&
    parts[7] === request.sha256.slice(0, 2) &&
    /^\d{4}-\d{2}-\d{2}$/.test(dateText) &&
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === dateText &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(objectId) &&
    name === `${objectId}-${safeFilename}` &&
    parts.every((part) =>
      part.length > 0 && part !== "." && part !== ".." && !part.includes("\\")
    ) &&
    [...result.key].every((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code >= 32 && code !== 127;
    });
}
