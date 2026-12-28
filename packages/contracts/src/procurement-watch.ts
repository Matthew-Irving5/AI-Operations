import { z } from 'zod';
import { procurementDecisionRecordSchema } from './procurement.ts';

const timestamp = z.iso.datetime({ offset: true });
const id = z.string().uuid();

/** A bounded, read-only watch over an existing decision candidate. */
export const procurementWatchSchema = z
  .strictObject({
    userId: id,
    decisionId: id,
    decisionRevision: z.int().positive(),
    candidateId: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
    currency: z.string().regex(/^[A-Z]{3}$/),
    threshold: z.strictObject({ kind: z.literal('at_or_below'), amountMinor: z.int().positive() }),
    state: z.enum(['enabled', 'paused', 'cancelled']),
    startsAt: timestamp,
    expiresAt: timestamp,
    maxDurationMinutes: z.int().positive(),
  })
  .refine((watch) => {
    const duration = Date.parse(watch.expiresAt) - Date.parse(watch.startsAt);
    const maximum = watch.maxDurationMinutes * 60_000;
    return Number.isSafeInteger(maximum) && duration > 0 && duration <= maximum;
  }, 'Watch expiry must be inside its maximum duration');

const decisionReference = z.strictObject({
  userId: id,
  decisionId: id,
  revision: z.int().positive(),
  record: procurementDecisionRecordSchema,
});

/** Bind the watch to the supplied decision revision without granting purchase authority. */
export function validateProcurementWatchDecision(
  watchInput: unknown,
  decisionInput: unknown,
  asOf: string,
) {
  const watch = procurementWatchSchema.parse(watchInput);
  const decision = decisionReference.parse(decisionInput);
  const now = Date.parse(timestamp.parse(asOf));
  if (
    watch.userId !== decision.userId ||
    watch.decisionId !== decision.decisionId ||
    watch.decisionRevision !== decision.revision
  )
    throw new Error('procurement_watch_decision_mismatch');
  const candidate = decision.record.candidates.find((item) => item.id === watch.candidateId);
  if (!candidate) throw new Error('procurement_watch_candidate_missing');
  if (
    watch.currency !== decision.record.request.currency ||
    watch.currency !== candidate.offer.currency
  )
    throw new Error('procurement_watch_currency_mismatch');
  const state =
    watch.state !== 'enabled'
      ? watch.state
      : now >= Date.parse(watch.expiresAt)
        ? 'expired'
        : now < Date.parse(watch.startsAt)
          ? 'not_started'
          : 'eligible';
  return { state, authority: 'observe_only' as const, watch };
}

export type ProcurementWatch = z.infer<typeof procurementWatchSchema>;
