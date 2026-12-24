import { describe, expect, it } from 'vitest';
import { aggregateSubsystemHealth, subsystemHealthObservationSchema } from './systems-health';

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

const base = { ...observation, correlationId: '00000000-0000-4000-8000-000000000001' };
describe('subsystem health aggregation', () => {
  it.each([
    ['queue', 'drained', 'healthy'],
    ['provider', 'transient_outage', 'degraded'],
    ['device', 'expected_offline', 'intentionally_disabled'],
    ['device', 'heartbeat_expired', 'stale'],
    ['schedule', 'overdue', 'stale'],
    ['notification', 'retrying', 'degraded'],
    ['cost', 'cap_reached', 'blocked'],
    ['eval', 'inconclusive', 'degraded'],
  ])('maps %s %s without false incidents', (kind, status, state) => {
    const result = aggregateSubsystemHealth([{ ...base, kind, status }]);
    expect(result).toMatchObject({ state, incident: false, capabilityRegression: false });
    expect(result.observations[0]).toMatchObject(base);
  });
  it('isolates a confirmed regression, stable for any input order', () => {
    const signals = [
      { ...base, kind: 'device', status: 'expected_offline' },
      { ...base, kind: 'provider', status: 'transient_outage' },
      { ...base, kind: 'eval', status: 'regression' },
    ];
    const result = aggregateSubsystemHealth(signals);
    expect(result).toEqual(aggregateSubsystemHealth([...signals].reverse()));
    expect(result).toMatchObject({ state: 'failed', incident: true, capabilityRegression: true });
    expect(result.observations.filter((o) => o.capabilityRegression).map((o) => o.kind)).toEqual([
      'eval',
    ]);
  });
  it('requires a verified staging restore before accepting backup evidence', () => {
    const backup = { ...base, kind: 'backup', status: 'verified' };
    expect(() => aggregateSubsystemHealth([backup])).toThrow();
    const restoreEvidence = {
      drillId: base.correlationId,
      verifiedAt: base.last_known_good,
      environment: 'staging',
      keyVerified: true,
      checksumVerified: true,
      recordCountVerified: true,
      readBackVerified: true,
    };
    expect(() =>
      aggregateSubsystemHealth([
        { ...backup, restoreEvidence: { ...restoreEvidence, readBackVerified: false } },
      ]),
    ).toThrow();
    expect(aggregateSubsystemHealth([{ ...backup, restoreEvidence }]).state).toBe('healthy');
  });
  it('rejects invalid and duplicate evidence', () => {
    const s = { ...base, kind: 'notification', status: 'failed' };
    expect(aggregateSubsystemHealth([s])).toMatchObject({
      incident: true,
      capabilityRegression: false,
    });
    for (const input of [
      [],
      [s, s],
      [{ ...s, status: 'regression' }],
      [{ ...s, correlationId: 'bad' }],
    ])
      expect(() => aggregateSubsystemHealth(input)).toThrow();
  });
});
