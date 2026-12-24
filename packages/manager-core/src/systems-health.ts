import { freshnessEvaluationInputSchema, traceEventSchema } from '@ai-operations/contracts';
import { z } from 'zod';

export const subsystemHealthObservationSchema = z.strictObject({
  subsystem: z.string().trim().min(1),
  state: z.enum(['healthy', 'degraded', 'blocked', 'stale', 'failed', 'intentionally_disabled']),
  cause: z.string().trim().min(1),
  evidence: traceEventSchema.shape.redactedMetadata,
  last_known_good: freshnessEvaluationInputSchema.shape.lastSuccessAt,
});

export type SubsystemHealthObservation = z.infer<typeof subsystemHealthObservationSchema>;

const signal = {
  ...subsystemHealthObservationSchema.omit({ state: true }).shape,
  correlationId: traceEventSchema.shape.correlationId,
};
const restoreProof = z.strictObject({
  drillId: z.uuid(),
  verifiedAt: traceEventSchema.shape.occurredAt,
  environment: z.literal('staging'),
  keyVerified: z.literal(true),
  checksumVerified: z.literal(true),
  recordCountVerified: z.literal(true),
  readBackVerified: z.literal(true),
});

export const subsystemSignalSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...signal,
    kind: z.literal('queue'),
    status: z.enum(['drained', 'backlogged', 'stalled', 'disabled']),
  }),
  z.strictObject({
    ...signal,
    kind: z.literal('provider'),
    status: z.enum(['available', 'transient_outage', 'access_denied', 'disabled']),
  }),
  z.strictObject({
    ...signal,
    kind: z.literal('device'),
    status: z.enum(['online', 'expected_offline', 'heartbeat_expired', 'disabled']),
  }),
  z.strictObject({
    ...signal,
    kind: z.literal('schedule'),
    status: z.enum(['on_time', 'overdue', 'disabled']),
  }),
  z.strictObject({
    ...signal,
    kind: z.literal('notification'),
    status: z.enum(['delivered', 'retrying', 'failed', 'disabled']),
  }),
  z.strictObject({
    ...signal,
    kind: z.literal('cost'),
    status: z.enum(['within_budget', 'near_limit', 'cap_reached', 'disabled']),
  }),
  z.strictObject({
    ...signal,
    kind: z.literal('eval'),
    status: z.enum(['passed', 'regression', 'inconclusive', 'disabled']),
  }),
  z.strictObject({
    ...signal,
    kind: z.literal('backup'),
    status: z.enum(['verified', 'overdue', 'failed', 'disabled']),
    restoreEvidence: restoreProof,
  }),
]);
type Signal = z.infer<typeof subsystemSignalSchema>;
type State = SubsystemHealthObservation['state'];
const states = {
  drained: 'healthy',
  backlogged: 'degraded',
  stalled: 'failed',
  disabled: 'intentionally_disabled',
  available: 'healthy',
  transient_outage: 'degraded',
  access_denied: 'blocked',
  online: 'healthy',
  expected_offline: 'intentionally_disabled',
  heartbeat_expired: 'stale',
  on_time: 'healthy',
  overdue: 'stale',
  delivered: 'healthy',
  retrying: 'degraded',
  failed: 'failed',
  within_budget: 'healthy',
  near_limit: 'degraded',
  cap_reached: 'blocked',
  passed: 'healthy',
  regression: 'failed',
  inconclusive: 'degraded',
  verified: 'healthy',
} satisfies Record<Signal['status'], State>;
const severity: Record<State, number> = {
  intentionally_disabled: 0,
  healthy: 1,
  degraded: 2,
  stale: 3,
  blocked: 4,
  failed: 5,
};

// Each input represents a current observation. Callers omit backup until a verified drill exists.
export function aggregateSubsystemHealth(input: unknown) {
  const signals = z.array(subsystemSignalSchema).min(1).parse(input);
  const observations = signals
    .map((s) => ({
      ...s,
      state: states[s.status],
      capabilityRegression: s.kind === 'eval' && s.status === 'regression',
      incident: s.status === 'stalled' || s.status === 'failed' || s.status === 'regression',
    }))
    .sort(
      (a, b) =>
        severity[b.state] - severity[a.state] ||
        compare(a.subsystem, b.subsystem) ||
        compare(a.kind, b.kind) ||
        compare(a.correlationId, b.correlationId),
    );
  const keys = observations.map((o) => JSON.stringify([o.subsystem, o.kind, o.correlationId]));
  if (new Set(keys).size !== keys.length)
    throw new Error('Duplicate subsystem observation for correlation');
  return {
    state: observations[0]!.state,
    observations,
    capabilityRegression: observations.some((o) => o.capabilityRegression),
    incident: observations.some((o) => o.incident),
  };
}
function compare(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}
