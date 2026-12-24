import { z } from 'zod';

const requirement = {
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
  label: z.string().trim().min(1).max(300),
};

export const procurementRequirementSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...requirement, kind: z.literal('hard') }),
  z.strictObject({
    ...requirement,
    kind: z.literal('preference'),
    weight: z.number().int().min(1).max(100),
  }),
]);

export type ProcurementRequirement = z.infer<typeof procurementRequirementSchema>;

const label = requirement.label;
const prose = z.string().trim().min(1);
const currency = z.string().regex(/^[A-Z]{3}$/);
const money = z.int().nonnegative().nullable();
const timestamp = z.iso.datetime({ offset: true });
const https = z.url({ protocol: /^https$/ }).refine((value) => {
  try {
    const url = new URL(value);
    return !url.username && !url.password;
  } catch {
    return false;
  }
});
const urls = z.array(https).max(20);
function unique(rows: { id: string }[]) {
  return new Set(rows.map((row) => row.id)).size === rows.length;
}

export const procurementLaunchRequestSchema = z.strictObject({
  item: label.min(3),
  purpose: prose.min(3).max(2000),
  market: prose.min(2).max(120),
  currency,
  maxTotalCostMinor: z.int().positive(),
  requiredBy: z.iso.date().nullable(),
  requirements: z
    .array(procurementRequirementSchema)
    .min(1)
    .max(25)
    .refine(unique, 'Duplicate requirement')
    .refine((rows) => rows.some((row) => row.kind === 'hard'), 'Hard requirement required'),
  existingProducts: z.array(prose).max(20),
});
export const procurementOfferSchema = z
  .strictObject({
    currency,
    itemPriceMinor: money,
    deliveryMinor: money,
    requiredAccessoriesMinor: money,
    mandatoryFeesMinor: money,
    priceType: z.enum(['current_offer', 'list_price', 'indicative', 'historical']),
    observedAt: timestamp.nullable(),
    sourceUrls: urls,
  })
  .refine(
    (row) => row.priceType !== 'current_offer' || row.observedAt !== null,
    'Current offer requires observation time',
  );
export const procurementAssessmentSchema = z.strictObject({
  requirementId: requirement.id,
  result: z.enum(['compatible', 'incompatible', 'unknown']),
  evidenceUrls: urls,
});
export const procurementReviewSchema = z.strictObject({
  sourceUrl: https,
  sourceKind: z.enum(['independent', 'marketplace', 'retailer', 'manufacturer']),
  retrievedAt: timestamp,
  rating: z.number().min(0).max(5).nullable(),
  reviewCount: z.int().nonnegative().nullable(),
  summary: prose,
  sampleQuality: z.enum(['unknown', 'limited', 'representative']).optional(),
  claims: z
    .array(
      z.strictObject({
        topic: requirement.id,
        stance: z.enum(['supports', 'disputes']),
        detail: prose,
      }),
    )
    .max(25)
    .optional(),
});
export const procurementCandidateSchema = z.strictObject({
  id: requirement.id,
  title: prose,
  productUrl: https,
  merchant: prose,
  sellerEvidence: z
    .strictObject({
      sourceUrl: https,
      retrievedAt: timestamp,
      quality: z.enum(['unknown', 'concerns', 'verified']),
    })
    .optional(),
  aftercare: z
    .strictObject({
      sourceUrl: https,
      retrievedAt: timestamp,
      warrantyCostMinor: money,
      returnCostMinor: money,
    })
    .optional(),
  offer: procurementOfferSchema,
  assessments: z
    .array(procurementAssessmentSchema)
    .min(1)
    .max(25)
    .refine(
      (rows) => new Set(rows.map((row) => row.requirementId)).size === rows.length,
      'Duplicate assessment',
    ),
  reviews: z.array(procurementReviewSchema).max(20),
  warrantySummary: prose,
  returnsSummary: prose,
  warrantyAndReturnsSourceUrls: urls,
  rationale: prose,
});
export const procurementDecisionInputSchema = z
  .strictObject({
    request: procurementLaunchRequestSchema,
    candidates: z
      .array(procurementCandidateSchema)
      .min(1)
      .max(20)
      .refine(unique, 'Duplicate candidate'),
    rationale: prose,
  })
  .refine(
    ({ request, candidates }) =>
      candidates.every(
        (c) =>
          c.offer.currency === request.currency &&
          c.assessments.length === request.requirements.length &&
          request.requirements.every((r) => c.assessments.some((a) => a.requirementId === r.id)),
      ),
    'Match currency and assess every requirement exactly once',
  );
export const procurementCandidateResultSchema = z
  .strictObject({
    candidateId: requirement.id,
    status: z.enum(['eligible', 'excluded', 'unresolved']),
    rank: z.int().positive().nullable(),
    totalCostMinor: money,
    priceConfidence: z.enum(['current_verified', 'indicative', 'historical', 'unknown']),
    preferenceScore: z.int().nonnegative().max(2400),
    exclusionReasons: z.array(prose),
  })
  .refine(
    (r) =>
      (r.status === 'eligible') === (r.rank !== null) &&
      (r.totalCostMinor !== null || r.status === 'unresolved'),
    'Only eligible results have ranks and unknown costs require unresolved status',
  );
export const procurementDecisionRecordSchema = procurementDecisionInputSchema
  .safeExtend({
    version: z.literal(1),
    results: z.array(procurementCandidateResultSchema).min(1).max(20),
    selectedCandidateId: requirement.id.nullable(),
    bestValueCandidateId: requirement.id.nullable(),
    rankingReasons: z.array(prose).min(1),
  })
  .refine(({ request, candidates, results, selectedCandidateId, bestValueCandidateId }) => {
    if (results.length !== candidates.length) return false;
    const hard = new Set(request.requirements.filter((r) => r.kind === 'hard').map((r) => r.id));
    const selectable = [selectedCandidateId, bestValueCandidateId].every(
      (id) => id === null || results.some((r) => r.candidateId === id && r.status === 'eligible'),
    );
    return (
      selectable &&
      candidates.every(({ id, offer, assessments }) => {
        const result = results.find((r) => r.candidateId === id);
        if (!result) return false;
        const checks = assessments.filter((a) => hard.has(a.requirementId));
        const parts = [
          offer.itemPriceMinor,
          offer.deliveryMinor,
          offer.requiredAccessoriesMinor,
          offer.mandatoryFeesMinor,
        ];
        const total = parts.includes(null)
          ? null
          : parts.reduce<number>((sum, n) => sum + (n ?? 0), 0);
        if (result.totalCostMinor !== total) return false;
        if (total === null || checks.some((a) => a.result === 'unknown'))
          return result.status === 'unresolved';
        if (total > request.maxTotalCostMinor || checks.some((a) => a.result === 'incompatible'))
          return result.status === 'excluded';
        if (offer.priceType !== 'current_offer' || !offer.sourceUrls.length)
          return result.status === 'unresolved';
        return result.status === 'eligible';
      })
    );
  }, 'Results must match candidate costs, hard requirements and eligible selections');

export type ProcurementLaunchRequest = z.infer<typeof procurementLaunchRequestSchema>;
export type ProcurementOffer = z.infer<typeof procurementOfferSchema>;
export type ProcurementAssessment = z.infer<typeof procurementAssessmentSchema>;
export type ProcurementReview = z.infer<typeof procurementReviewSchema>;
export type ProcurementCandidate = z.infer<typeof procurementCandidateSchema>;
export type ProcurementDecisionInput = z.infer<typeof procurementDecisionInputSchema>;
export type ProcurementCandidateResult = z.infer<typeof procurementCandidateResultSchema>;
export type ProcurementDecisionRecord = z.infer<typeof procurementDecisionRecordSchema>;
