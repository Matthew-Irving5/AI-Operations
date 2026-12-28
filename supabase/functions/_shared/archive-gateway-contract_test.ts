import {
  type ArchiveGatewayRequest,
  matchesArchiveGatewayResult,
} from "./archive-gateway-contract.ts";

Deno.test("archive acknowledgements match both domain and owner evidence", () => {
  const userId = "11111111-1111-4111-8111-111111111111";
  const sha256 = "ab".repeat(32);
  const objectId = "22222222-2222-4222-8222-222222222222";
  for (const domain of ["finance", "health"] as const) {
    const request: ArchiveGatewayRequest = {
      domain,
      userId,
      sha256,
      bytes: 12,
      mimeType: domain === "finance" ? "text/csv" : "application/json",
      filename: domain === "finance" ? "statement.csv" : "health.json",
    };
    const kind = domain === "finance" ? "statement" : "raw-health-export";
    const result = {
      ok: true,
      userId,
      sha256,
      bytes: request.bytes,
      mimeType: request.mimeType,
      replay: false,
      key:
        `staging/${userId}/${domain}/2026/12/27/${kind}/ab/${objectId}-${request.filename}`,
    };
    if (!matchesArchiveGatewayResult(result, request)) {
      throw new Error("valid acknowledgement rejected");
    }
    for (
      const invalid of [
        { ...result, ok: false },
        { ...result, userId: "other" },
        { ...result, bytes: 13 },
        { ...result, sha256: "cd".repeat(32) },
        { ...result, mimeType: "text/plain" },
        { ...result, key: result.key.replace(userId, "other") },
        { ...result, key: result.key.replace("/12/27/", "/02/30/") },
        { ...result, key: result.key.replace(request.filename, "other") },
      ]
    ) {
      if (matchesArchiveGatewayResult(invalid, request)) {
        throw new Error("invalid acknowledgement accepted");
      }
    }
    if (matchesArchiveGatewayResult(result, { ...request, key: "other" })) {
      throw new Error("conflicting replay accepted");
    }
  }
});
