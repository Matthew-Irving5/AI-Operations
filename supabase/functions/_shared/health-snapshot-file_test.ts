import { strict as assert } from "node:assert";
import { readHealthSnapshotFile } from "./health-snapshot-file.ts";
import { MOBILE_LIMITS } from "./mobile-snapshot.ts";
const time = "2026-08-20T12:00:00+01:00";
const sample = {
  record_id: "synthetic",
  source: "health",
  kind: "health_sample",
  payload: {
    type: "Steps",
    value: "1234",
    unit: "count",
    start_at: time,
    end_at: time,
  },
};
const snapshot = {
  schema_version: 1,
  snapshot_id: "00000000-0000-4000-8000-000000000094",
  request_id: "00000000-0000-4000-8000-000000000095",
  client: { type: "ios-shortcut", version: "1.0.0" },
  captured_at: time,
  sources: [{
    source: "health",
    requested: true,
    captured: true,
    captured_at: time,
    record_count: 1,
    error: null,
  }],
  records: [sample],
  attachments: [],
};
function upload(...raw: string[]) {
  const form = new FormData();
  for (const text of raw) {
    form.append(
      "file",
      new Blob([text], { type: "application/json" }),
      "synthetic.json",
    );
  }
  return new Request("https://example.test", { method: "POST", body: form });
}
Deno.test("single Health file retains original JSON and replay identities", async () => {
  const raw = JSON.stringify(snapshot, null, 2);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await readHealthSnapshotFile(upload(raw)), {
      ok: true,
      raw,
    });
  }
});
Deno.test("rejects malformed, multiple, empty or mixed-source files without leaking samples", async () => {
  const raw = JSON.stringify(snapshot);
  for (
    const request of [
      upload(),
      upload(raw, raw),
      upload("secret invalid"),
      upload(JSON.stringify({ ...snapshot, schema_version: 3 })),
      upload(
        JSON.stringify({
          ...snapshot,
          records: [{ ...sample, source: "calendar" }],
        }),
      ),
      upload(JSON.stringify({ ...snapshot, records: [] })),
    ]
  ) {
    assert.deepEqual(await readHealthSnapshotFile(request), {
      ok: false,
      status: 400,
      code: "invalid_health_snapshot_file",
    });
  }
});
Deno.test("caps actual streamed bytes without trusting the size header", async () => {
  const request = upload("x".repeat(MOBILE_LIMITS.requestBytes));
  request.headers.set("content-length", "10");
  assert.deepEqual(await readHealthSnapshotFile(request), {
    ok: false,
    status: 413,
    code: "payload_too_large",
  });
});
