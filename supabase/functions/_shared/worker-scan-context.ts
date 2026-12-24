import { z } from "npm:zod@4.6.6";

const id = z.string().uuid();

/** Optional poll context for workers that understand versioned scan provenance. */
export const workerScanContextSchema = z.strictObject({
  version: z.literal(1),
  deviceId: id,
  scanId: id,
  runId: id,
  correlationId: id,
});
