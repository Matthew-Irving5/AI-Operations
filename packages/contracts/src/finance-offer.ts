import { z } from 'zod';

const minor = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const timestamp = z.string().datetime({ offset: true });
const offerSchema = z.strictObject({
  id: z.uuid(),
  sourceUrl: z.url().refine((value) => {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  }),
  observedAt: timestamp,
  sourceAuthority: z.enum(['primary', 'authoritative', 'secondary', 'unknown']),
  conditions: z.array(z.string().trim().min(1)).min(1),
  deadline: timestamp,
  rewardMinor: minor,
  costsMinor: minor,
  probabilityBps: z.number().int().min(0).max(10_000),
  currency: z.literal('GBP'),
  effort: z.enum(['low', 'medium', 'high']),
  risk: z.enum(['low', 'medium', 'high', 'unknown']),
  uncertainty: z.enum(['low', 'medium', 'high', 'unknown']),
  nextAction: z.enum(['review_terms', 'verify_eligibility', 'decline']),
  requirements: z
    .array(
      z.strictObject({
        key: z.string().trim().min(1),
        result: z.enum(['pass', 'fail', 'unknown']),
        verification: z.enum(['verified', 'unverified']),
        evidenceIds: z.array(z.uuid()),
      }),
    )
    .min(1),
});

/** Evaluate sourced offer evidence without opening accounts or assuming eligibility. */
export function evaluateFinanceOffer(input: unknown, asOf: string) {
  const offer = offerSchema.parse(input);
  const now = Date.parse(timestamp.parse(asOf));
  const keys = new Set(offer.requirements.map((requirement) => requirement.key));
  if (keys.size !== offer.requirements.length) throw new Error('duplicate_offer_requirement');
  const gross = (BigInt(offer.rewardMinor) * BigInt(offer.probabilityBps) + 5000n) / 10000n;
  const net = gross - BigInt(offer.costsMinor);
  if (net > BigInt(Number.MAX_SAFE_INTEGER) || net < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error('offer_value_out_of_range');
  }
  const verified = (requirement: (typeof offer.requirements)[number]) =>
    requirement.verification === 'verified' && requirement.evidenceIds.length > 0;
  const excluded =
    Date.parse(offer.deadline) <= now ||
    offer.requirements.some(
      (requirement) => verified(requirement) && requirement.result === 'fail',
    );
  const age = now - Date.parse(offer.observedAt);
  const uncertain =
    age < 0 ||
    age > 24 * 60 * 60 * 1000 ||
    !['primary', 'authoritative'].includes(offer.sourceAuthority) ||
    offer.requirements.some(
      (requirement) => !verified(requirement) || requirement.result === 'unknown',
    );
  return Object.freeze({
    ...offer,
    grossExpectedMinor: Number(gross),
    netExpectedMinor: Number(net),
    eligibility: excluded
      ? ('excluded' as const)
      : uncertain
        ? ('unknown' as const)
        : ('eligible' as const),
  });
}
