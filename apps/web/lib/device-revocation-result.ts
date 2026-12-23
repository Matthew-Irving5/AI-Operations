import { z } from 'zod';

const revokedDeviceSchema = z.object({
  status: z.literal('revoked'),
  deviceId: z.string().uuid(),
});

export function confirmsDeviceRevocation(response: unknown, requestedDeviceId: string | undefined) {
  const parsed = revokedDeviceSchema.safeParse(response);
  return parsed.success && parsed.data.deviceId === requestedDeviceId;
}
