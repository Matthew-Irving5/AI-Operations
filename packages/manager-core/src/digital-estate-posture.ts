type SecurityControl = 'defender' | 'firewall' | 'bitlocker';
type ObservedState = 'enabled' | 'disabled' | 'unknown';

type PostureEvidence = Readonly<{
  control: SecurityControl;
  state: ObservedState;
  observedAt: string;
  evidenceId: string;
}>;

/** Classify reported control observations without inferring malware or accessing a device. */
export function evaluateSecurityPosture(
  evidence: readonly PostureEvidence[],
  now: string,
  maxAgeMs: number,
) {
  const current = Date.parse(now);
  if (!Number.isFinite(current) || !Number.isSafeInteger(maxAgeMs) || maxAgeMs < 0) {
    throw new Error('invalid_posture_time_policy');
  }
  const seen = new Set<SecurityControl>();
  return evidence.map(({ control, state, observedAt, evidenceId }) => {
    if (
      !['defender', 'firewall', 'bitlocker'].includes(control) ||
      seen.has(control) ||
      !['enabled', 'disabled', 'unknown'].includes(state) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(evidenceId)
    ) {
      throw new Error('invalid_posture_evidence');
    }
    seen.add(control);
    const observed = Date.parse(observedAt);
    if (!Number.isFinite(observed) || observed > current)
      throw new Error('invalid_posture_timestamp');
    const classification =
      current - observed > maxAgeMs
        ? ('stale_observation' as const)
        : state === 'unknown'
          ? ('unknown_observation' as const)
          : state === 'disabled'
            ? ('disabled_observation' as const)
            : ('enabled_observation' as const);
    return { control, state, observedAt, evidenceId, classification };
  });
}
