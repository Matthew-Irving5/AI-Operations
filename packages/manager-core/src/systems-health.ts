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
