import { describe, expect, it } from 'vitest';
import { subsystemHealthObservationSchema } from './systems-health';

const observation = {
  subsystem: 'calendar',
  cause: 'Source freshness check',
  evidence: { source: 'calendar', checks: { ageSeconds: 1800 } },
  last_known_good: '2026-12-21T10:00:00+01:00',
};

describe('subsystem health observation', () => {
  it.each(['healthy', 'degraded', 'blocked', 'stale', 'failed', 'intentionally_disabled'])(
    'preserves %s and its evidence',
    (state) => {
      const input = { ...observation, state };
      expect(subsystemHealthObservationSchema.parse(input)).toEqual(input);
    },
  );

  it('keeps an intentionally disabled source distinct from a failure before first success', () => {
    const disabled = {
      ...observation,
      state: 'intentionally_disabled',
      cause: 'Disabled by owner',
      evidence: { enabled: false },
      last_known_good: null,
    };
    expect(subsystemHealthObservationSchema.parse(disabled)).toEqual(disabled);
  });

  it.each([
    { state: 'unknown' },
    { cause: ' ' },
    { evidence: null },
    { last_known_good: '2026-12-21T10:00:00' },
  ])('rejects invalid observation fields %j', (invalid) => {
    const input = { ...observation, state: 'healthy', ...invalid };
    expect(subsystemHealthObservationSchema.safeParse(input).success).toBe(false);
  });
});
