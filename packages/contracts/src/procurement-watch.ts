import { z } from 'zod';
import { procurementDecisionRecordSchema, procurementOfferSchema } from './procurement.ts';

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

const sourceUrl = z.url({ protocol: /^https$/ }).refine((value) => {
  try {
    const url = new URL(value);
    return !url.username && !url.password;
  } catch {
    return false;
  }
});
const observationSource = z.strictObject({ sourceUrl, observedAt: timestamp });
const watchObservation = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('unavailable') }),
  z.strictObject({
    status: z.literal('out_of_stock'),
    candidateId: z.string(),
    source: observationSource,
  }),
  z.strictObject({
    status: z.literal('available'),
    candidateId: z.string(),
    source: observationSource,
    offer: procurementOfferSchema,
  }),
]);

/** Compare only fresh sourced all-in prices. No result authorizes a purchase. */
export function compareProcurementWatchObservation(
  watchInput: unknown,
  decisionInput: unknown,
  observationInput: unknown,
  asOf: string,
  maxAgeMs: number,
) {
  const { watch, state, authority } = validateProcurementWatchDecision(
    watchInput,
    decisionInput,
    asOf,
  );
  if (state !== 'eligible') return { status: 'inactive' as const, state, authority };
  const degraded = (reason: string) => ({ status: 'degraded' as const, reason, authority });
  const parsed = watchObservation.safeParse(observationInput);
  if (!parsed.success) return degraded('invalid_observation');
  const observation = parsed.data;
  if (observation.status === 'unavailable') return degraded('source_unavailable');
  if (observation.candidateId !== watch.candidateId) return degraded('candidate_mismatch');
  const now = Date.parse(asOf);
  const fresh = (value: string) => {
    const age = now - Date.parse(value);
    return Number.isSafeInteger(maxAgeMs) && maxAgeMs >= 0 && age >= 0 && age <= maxAgeMs;
  };
  if (!fresh(observation.source.observedAt)) return degraded('source_not_current');
  if (observation.status === 'out_of_stock') return { status: 'out_of_stock' as const, authority };
  const offer = observation.offer;
  if (offer.currency !== watch.currency) return degraded('currency_mismatch');
  if (
    offer.priceType !== 'current_offer' ||
    !offer.observedAt ||
    !offer.sourceUrls.length ||
    !fresh(offer.observedAt)
  )
    return degraded('price_not_current');
  const components = [
    offer.itemPriceMinor,
    offer.deliveryMinor,
    offer.requiredAccessoriesMinor,
    offer.mandatoryFeesMinor,
  ];
  if (components.some((amount) => amount === null)) return degraded('all_in_cost_unknown');
  const totalMinor = components.reduce<number>((sum, amount) => sum + (amount ?? 0), 0);
  if (!Number.isSafeInteger(totalMinor)) return degraded('all_in_cost_invalid');
  return {
    status:
      totalMinor <= watch.threshold.amountMinor
        ? ('condition_met' as const)
        : ('condition_not_met' as const),
    totalMinor,
    currency: watch.currency,
    authority,
  };
}
