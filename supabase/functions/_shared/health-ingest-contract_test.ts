import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  HEALTH_IMPORT_MAX_BYTES,
  parseHealthImportFile,
} from "./health-ingest-contract.ts";

const fixture = {
  idempotencyKey: "synthetic-health-001",
  collectedFrom: "2026-08-20T00:00:00Z",
  collectedTo: "2026-08-21T00:00:00Z",
  samples: [{
    externalId: "synthetic-steps-1",
    metric: "steps",
    observedAt: "2026-08-20T12:00:00Z",
    value: 12,
    unit: "count",
    revision: 1,
  }],
};

Deno.test("one JSON file parses the bulk Health ingestion contract", async () => {
  assertEquals(
    await parseHealthImportFile(new Blob([JSON.stringify(fixture)])),
    { ok: true, value: fixture },
  );
});

Deno.test("invalid Health files return only a safe error code", async () => {
  const invalidFiles = [
    new Blob(["not JSON"]),
    new Blob([new Uint8Array([0xff])]),
    new Blob([
      JSON.stringify({
        ...fixture,
        samples: [{ ...fixture.samples[0], value: "12" }],
      }),
    ]),
    new Blob([
      JSON.stringify({
        ...fixture,
        samples: [{ ...fixture.samples[0], observedAt: "invalid" }],
      }),
    ]),
    new Blob([JSON.stringify({ ...fixture, idempotencyKey: "bad" })]),
  ];
  for (const file of invalidFiles) {
    assertEquals(await parseHealthImportFile(file), {
      ok: false,
      code: "invalid_health_file",
    });
  }
});

Deno.test("oversized Health files are rejected before reading", async () => {
  let read = false;
  const result = await parseHealthImportFile({
    size: HEALTH_IMPORT_MAX_BYTES + 1,
    arrayBuffer: () => {
      read = true;
      return Promise.resolve(new ArrayBuffer(0));
    },
  });
  assertEquals(result, { ok: false, code: "file_too_large" });
  assert(!read);
});

Deno.test("file read failures and inaccurate sizes fail safely", async () => {
  assertEquals(
    await parseHealthImportFile({
      size: 0,
      arrayBuffer: () => Promise.reject(new Error("synthetic read failure")),
    }),
    { ok: false, code: "invalid_health_file" },
  );
  assertEquals(
    await parseHealthImportFile({
      size: 0,
      arrayBuffer: () =>
        Promise.resolve(new ArrayBuffer(HEALTH_IMPORT_MAX_BYTES + 1)),
    }),
    { ok: false, code: "file_too_large" },
  );
});
