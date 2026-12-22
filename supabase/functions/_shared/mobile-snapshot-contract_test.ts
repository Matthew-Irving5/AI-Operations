import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { MOBILE_LIMITS } from "./mobile-snapshot.ts";
import {
  mobileEnvelopeSchema,
  mobileRecordSchema,
} from "./mobile-snapshot-contract.ts";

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
