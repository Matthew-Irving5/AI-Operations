import { describe, expect, it } from 'vitest';
import { confirmsDeviceRevocation } from './device-revocation-result';

const deviceId = '00000000-0000-4000-8000-000000000001';

describe('device revocation confirmation', () => {
  it('confirms only the requested revoked device', () => {
    expect(confirmsDeviceRevocation({ status: 'revoked', deviceId }, deviceId)).toBe(true);
    expect(
      confirmsDeviceRevocation(
        { status: 'revoked', deviceId: '00000000-0000-4000-8000-000000000002' },
        deviceId,
      ),
    ).toBe(false);
  });

  it('rejects malformed and error responses', () => {
    for (const response of [
      null,
      'revoked',
      {},
      { status: 'revoked' },
      { status: 'revoked', deviceId: 'invalid' },
      { code: 'device_not_found', deviceId },
      { status: 'pending', deviceId },
    ]) {
      expect(confirmsDeviceRevocation(response, deviceId)).toBe(false);
    }
    expect(confirmsDeviceRevocation({ status: 'revoked', deviceId }, undefined)).toBe(false);
  });
});
