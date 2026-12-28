import { planScheduledDigitalScan } from "./digital-scan.ts";

const userId = "11c0d04b-9514-4ad8-983f-aaf4c21f32f2";
const deviceId = "fd24dd6f-e6da-482a-81c9-dcc7c5279906";
const root = "C:\\Synthetic\\Inventory";
const schedule = {
  userId,
  deviceId,
  enabled: true,
  scanKind: "lightweight",
  roots: [root],
};
const device = { userId, deviceId, state: "online", configuredRoots: [root] };
function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error("unexpected_scan_plan");
  }
}

Deno.test("scheduled scans retain configured roots and wait for an offline device", () => {
  equal(planScheduledDigitalScan(schedule, device), {
    status: "queued",
    deviceId,
    scanKind: "lightweight",
    roots: [root],
  });
  equal(planScheduledDigitalScan(schedule, { ...device, state: "offline" }), {
    status: "waiting_for_device",
    deviceId,
    scanKind: "lightweight",
    roots: [root],
  });
});

Deno.test("disabled, revoked, mismatched and unconfigured scopes cannot queue", () => {
  equal(
    planScheduledDigitalScan({ ...schedule, enabled: false }, device).status,
    "skipped",
  );
  equal(
    planScheduledDigitalScan(schedule, { ...device, state: "revoked" }).status,
    "skipped",
  );
  equal(
    planScheduledDigitalScan(schedule, { ...device, userId: deviceId }).status,
    "skipped",
  );
  equal(
    planScheduledDigitalScan({ ...schedule, roots: ["C:\\Other"] }, device),
    {
      status: "skipped",
      reason: "scope_not_configured",
    },
  );
  let rejected = false;
  try {
    planScheduledDigitalScan({
      ...schedule,
      roots: ["C:\\Synthetic\\..\\Other"],
    }, device);
  } catch {
    rejected = true;
  }
  equal(rejected, true);
});
