import { z } from "https://esm.sh/zod@4.6.6";
import { MOBILE_LIMITS } from "./mobile-snapshot.ts";

export const mobileIdentifier = z.string().regex(/^[a-z][a-z0-9._-]{0,63}$/);
export const mobileOffsetTimestamp = z.string().max(40).refine(
  (value) =>
    /(?:Z|[+-]\d{2}:\d{2})$/.test(value) && !Number.isNaN(Date.parse(value)),
  "offset-aware timestamp required",
);
export const mobileSourceSchema = z.object({
  source: mobileIdentifier,
  requested: z.boolean(),
  captured: z.boolean(),
  captured_at: mobileOffsetTimestamp.nullable(),
  record_count: z.number().int().nonnegative().max(MOBILE_LIMITS.records),
  error: z.string().max(256).nullable(),
}).strict();
export const mobileRecordSchema = z.object({
  // Apple Shortcuts can provide stable Calendar identifiers that are not
  // UUIDs (for example, title/date-derived identifiers). Preserve them as
  // opaque bounded identifiers; the database contract already stores text.
  record_id: z.string().min(1).max(64).refine(
    (value) =>
      [...value].every((character) => {
        const codePoint = character.codePointAt(0) ?? 0;
        return codePoint > 0x1f && codePoint !== 0x7f;
      }),
    "record_id must not contain control characters",
  ),
  source: mobileIdentifier,
  kind: mobileIdentifier,
  external_id: z.string().max(512).nullable().optional(),
  created_at: mobileOffsetTimestamp.nullable().optional(),
  modified_at: mobileOffsetTimestamp.nullable().optional(),
  payload: z.record(z.string(), z.unknown()),
}).strict();

const reminderV2Scope = z.object({
  contract_version: z.literal(2),
  list: z.enum(["Fitness Plan", "Household & Personal", "AI Actions"]),
});

// Device-specific list membership is checked by the authenticated ingest RPC.
export function mobileReminderValidationCode(raw: unknown): string | null {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  if (record.source !== "reminders" && record.kind !== "reminder") return null;
  if (record.source !== "reminders" || record.kind !== "reminder") {
    return "reminder_v2_required";
  }
  const payload = record.payload;
  if (
    typeof payload !== "object" || payload === null ||
    (payload as Record<string, unknown>).contract_version !== 2
  ) {
    return "reminder_v2_required";
  }
  return reminderV2Scope.safeParse(payload).success
    ? null
    : "invalid_reminders_v2_payload";
}
export const mobileEnvelopeSchema = z.object({
  // Reminder payloads may use contract_version 2 within the v1 transport.
  schema_version: z.literal(1, { error: "unsupported_schema_version" }),
  snapshot_id: z.string().uuid(),
  request_id: z.string().uuid(),
  client: z.object({
    type: z.literal("ios-shortcut"),
    version: z.string().min(1).max(32),
  }).strict(),
  captured_at: mobileOffsetTimestamp,
  sources: z.array(mobileSourceSchema).max(MOBILE_LIMITS.sources),
  records: z.array(z.unknown()).max(MOBILE_LIMITS.records),
  attachments: z.array(z.never()).length(0),
}).strict();
