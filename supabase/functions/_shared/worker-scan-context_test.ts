import { workerScanContextSchema } from "./worker-scan-context.ts";

const context = {
  version: 1,
  deviceId: "cc32e836-bc4f-4f65-b35c-14be094189f4",
  scanId: "da5289af-dffe-4b50-8d88-fc94178f7e1a",
  runId: "52f1a55e-67bc-44e2-8cfe-779343c17002",
  correlationId: "11c0d04b-9514-4ad8-983f-aaf4c21f32f2",
};

Deno.test("scan context requires a supported version and complete provenance", () => {
  if (!workerScanContextSchema.safeParse(context).success) {
    throw new Error("valid_context_rejected");
  }
  for (
    const value of [
      { ...context, version: 2 },
      { ...context, correlationId: null },
      { ...context, deviceId: "invalid" },
    ]
  ) {
    if (workerScanContextSchema.safeParse(value).success) {
      throw new Error("invalid_context_accepted");
    }
  }
});
