import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { MOBILE_LIMITS } from "./mobile-snapshot.ts";
import {
  mobileEnvelopeSchema,
  mobileRecordSchema,
  mobileReminderValidationCode,
} from "./mobile-snapshot-contract.ts";

const reminder = {
  record_id: "synthetic-reminder",
  source: "reminders",
  kind: "reminder",
  payload: {
    contract_version: 2,
    list: "AI Actions",
    title: "Synthetic",
    notes: "",
    priority: "none",
    is_completed: false,
    is_flagged: false,
    due_at: "",
    completion_at: "",
    url: "",
    has_subtasks: false,
  },
};

Deno.test("Reminder scope validation rejects malformed payloads before ingest", () => {
  assertEquals(mobileReminderValidationCode(reminder), null);
  assertEquals(
    mobileReminderValidationCode({
      ...reminder,
      payload: { ...reminder.payload, contract_version: 3 },
    }),
    "reminder_v2_required",
  );
  for (const list of [undefined, null, "Unapproved", 1]) {
    assertEquals(
      mobileReminderValidationCode({
        ...reminder,
        payload: { ...reminder.payload, list },
      }),
      "invalid_reminders_v2_payload",
    );
  }
  assertEquals(
    mobileReminderValidationCode({
      ...reminder,
      payload: { ...reminder.payload, is_flagged: "false" },
    }),
    null, // Typed adaptation retains its own rejection and retry evidence.
  );
  assertEquals(
    mobileReminderValidationCode({ ...reminder, source: "calendar" }),
    "reminder_v2_required",
  );
  assertEquals(
    mobileReminderValidationCode({
      source: "calendar",
      kind: "calendar_event",
      payload: {},
    }),
    null,
  );
});

Deno.test("mobile records do not require optional Apple identity timestamps", () => {
  assert(
    mobileRecordSchema.safeParse({
      record_id: "31000000-0000-4000-8000-000000000001",
      source: "reminders",
      kind: "reminder",
      payload: {},
    }).success,
  );
});

Deno.test("mobile records accept opaque Apple Calendar identifiers", () => {
  assert(
    mobileRecordSchema.safeParse({
      record_id: "Meeting (Personal) — 12 Sept 2026",
      source: "calendar",
      kind: "calendar_event",
      payload: {},
    }).success,
  );
  assertEquals(
    mobileRecordSchema.safeParse({
      record_id: "invalid\u0000id",
      source: "calendar",
      kind: "calendar_event",
      payload: {},
    }).success,
    false,
  );
});

Deno.test("mobile transport limits support health collection windows", () => {
  assertEquals(MOBILE_LIMITS.requestBytes, 8_388_608);
  assert(MOBILE_LIMITS.records >= 2_000);
  assert(MOBILE_LIMITS.recordBytes >= 16 * 1024);
  assert(MOBILE_LIMITS.sources >= 5);
});

const envelope = {
  schema_version: 1,
  snapshot_id: "30000000-0000-4000-8000-000000000001",
  request_id: "30000000-0000-4000-8000-000000000002",
  client: { type: "ios-shortcut", version: "1.0.0" },
  captured_at: "2026-08-20T12:00:00+01:00",
  sources: [],
  records: [],
  attachments: [],
};

Deno.test("empty five-source transport arrays remain valid", () => {
  assert(mobileEnvelopeSchema.safeParse(envelope).success);
});

Deno.test("v1 transport accepts Reminder v2 records without changing their version", () => {
  const record = {
    record_id: "synthetic-reminder",
    source: "reminders",
    kind: "reminder",
    payload: { contract_version: 2, list: "AI Actions" },
  };
  const parsed = mobileEnvelopeSchema.parse({
    ...envelope,
    sources: [{
      source: "reminders",
      requested: true,
      captured: true,
      captured_at: envelope.captured_at,
      record_count: 1,
      error: null,
    }],
    records: [record],
  });
  assertEquals(mobileRecordSchema.parse(parsed.records[0]), record);
});

Deno.test("unsupported and malformed transport versions fail with a redacted reason", () => {
  for (
    const schema_version of [
      2,
      99,
      "1",
      { private: "synthetic" },
      null,
      undefined,
    ]
  ) {
    const parsed = mobileEnvelopeSchema.safeParse({
      ...envelope,
      schema_version,
      sources: [{
        source: "health",
        requested: true,
        captured: true,
        captured_at: envelope.captured_at,
        record_count: 1,
        error: null,
      }],
      records: [{
        record_id: "synthetic-health",
        source: "health",
        kind: "health_sample",
        payload: { type: "Steps", value: "12", unit: "count" },
      }],
    });
    assert(!parsed.success);
    assertEquals(
      parsed.error.issues.map(({ path, message }) => ({ path, message })),
      [
        { path: ["schema_version"], message: "unsupported_schema_version" },
      ],
    );
  }
});
