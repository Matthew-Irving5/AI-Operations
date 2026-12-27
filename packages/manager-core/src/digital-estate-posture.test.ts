import { describe, expect, it } from 'vitest';
import { evaluateSecurityPosture } from './digital-estate-posture';

const now = '2026-01-02T00:00:00Z';
const fresh = '2026-01-01T23:59:00Z';
const stale = '2026-01-01T00:00:00Z';
const evidenceId = (suffix: string) => `10000000-0000-4000-8000-00000000000${suffix}`;

describe('factual security posture', () => {
  it('reports observed control state and evidence freshness without inferring malware', () => {
    const evidence = [
      { control: 'defender', state: 'enabled', observedAt: fresh, evidenceId: evidenceId('1') },
      { control: 'firewall', state: 'disabled', observedAt: fresh, evidenceId: evidenceId('2') },
      { control: 'bitlocker', state: 'disabled', observedAt: stale, evidenceId: evidenceId('3') },
    ] as const;
    expect(evaluateSecurityPosture(evidence, now, 300_000)).toEqual([
      { ...evidence[0], classification: 'enabled_observation' },
      { ...evidence[1], classification: 'disabled_observation' },
      { ...evidence[2], classification: 'stale_observation' },
    ]);
  });

  it('keeps unknown states unknown and rejects conflicting or future evidence', () => {
    const item = {
      control: 'defender',
      state: 'unknown',
      observedAt: fresh,
      evidenceId: evidenceId('1'),
    } as const;
    expect(evaluateSecurityPosture([item], now, 300_000)[0]?.classification).toBe(
      'unknown_observation',
    );
    expect(() => evaluateSecurityPosture([item, item], now, 300_000)).toThrow(
      'invalid_posture_evidence',
    );
    expect(() =>
      evaluateSecurityPosture([{ ...item, observedAt: '2026-01-03T00:00:00Z' }], now, 300_000),
    ).toThrow('invalid_posture_timestamp');
  });
});
