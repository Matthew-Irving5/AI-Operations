import { z } from "https://esm.sh/zod@4.6.6";

export const HEALTH_IMPORT_MAX_BYTES = 5_000_000;

const dateString = z.string().refine(
  (value) => !Number.isNaN(Date.parse(value)),
  "Invalid timestamp",
);

export const healthImportSampleSchema = z.object({
  externalId: z.string().max(200),
  metric: z.string().regex(/^[a-z0-9_]{1,80}$/),
  observedAt: dateString,
  value: z.number().finite(),
  unit: z.string().max(24),
  deviceName: z.string().optional(),
  deletedAt: z.string().optional(),
  revision: z.number().int().positive().optional(),
}).passthrough();

export const healthImportSchema = z.object({
  idempotencyKey: z.string().regex(/^[a-zA-Z0-9:_-]{8,128}$/),
  collectedFrom: dateString,
  collectedTo: dateString,
  deviceName: z.string().optional(),
  samples: z.array(healthImportSampleSchema).max(10_000),
}).passthrough();

export type HealthImport = z.infer<typeof healthImportSchema>;

type HealthFileResult =
  | { ok: true; value: HealthImport }
  | { ok: false; code: "file_too_large" | "invalid_health_file" };

// A single JSON file using the bulk-exporter contract. Error results never
// include file names, sample values or parser messages.
export async function parseHealthImportFile(
  file: Pick<Blob, "size" | "arrayBuffer">,
): Promise<HealthFileResult> {
  if (file.size > HEALTH_IMPORT_MAX_BYTES) {
    return { ok: false, code: "file_too_large" };
  }
  try {
    const bytes = await file.arrayBuffer();
    if (bytes.byteLength > HEALTH_IMPORT_MAX_BYTES) {
      return { ok: false, code: "file_too_large" };
    }
    const raw: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
    const parsed = healthImportSchema.safeParse(raw);
    return parsed.success
      ? { ok: true, value: parsed.data }
      : { ok: false, code: "invalid_health_file" };
  } catch {
    return { ok: false, code: "invalid_health_file" };
  }
}
