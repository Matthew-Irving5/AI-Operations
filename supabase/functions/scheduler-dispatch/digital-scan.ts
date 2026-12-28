import { z } from "npm:zod@4.6.6";

const id = z.string().uuid();
const root = z.string().min(1).refine((value) => {
  // Only absolute Windows paths are valid poll requests. The worker still
  // resolves paths and checks local approved roots and reparse points.
  const absolute = /^[A-Za-z]:[\\/]/.test(value) ||
    /^\\\\[^\\/]+[\\/][^\\/]+/.test(value);
  return absolute && !value.includes("\0") &&
    !value.split(/[\\/]/).includes("..");
});
const roots = z.array(root).min(1).refine((items) =>
  new Set(items).size === items.length
);
const kind = z.enum(["lightweight", "deep"]);
const scheduleSchema = z.strictObject({
  userId: id,
  deviceId: id,
  enabled: z.boolean(),
  scanKind: kind,
  roots,
});
const deviceSchema = z.strictObject({
  userId: id,
  deviceId: id,
  state: z.enum(["online", "offline", "revoked"]),
  configuredRoots: roots,
});

/** Plan only the configured scope; local worker path validation remains mandatory. */
export function planScheduledDigitalScan(
  scheduleInput: unknown,
  deviceInput: unknown,
) {
  const schedule = scheduleSchema.parse(scheduleInput);
  const device = deviceSchema.parse(deviceInput);
  if (!schedule.enabled) {
    return { status: "skipped" as const, reason: "disabled" as const };
  }
  if (
    schedule.userId !== device.userId || schedule.deviceId !== device.deviceId
  ) {
    return { status: "skipped" as const, reason: "device_mismatch" as const };
  }
  if (device.state === "revoked") {
    return { status: "skipped" as const, reason: "device_revoked" as const };
  }
  if (schedule.roots.some((item) => !device.configuredRoots.includes(item))) {
    return {
      status: "skipped" as const,
      reason: "scope_not_configured" as const,
    };
  }
  return {
    status: device.state === "online"
      ? "queued" as const
      : "waiting_for_device" as const,
    deviceId: device.deviceId,
    scanKind: schedule.scanKind,
    roots: [...schedule.roots],
  };
}
