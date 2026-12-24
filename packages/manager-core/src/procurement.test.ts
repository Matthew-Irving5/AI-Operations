import { expect, it } from 'vitest';
import {
  procurementDecisionRecordSchema,
  type ProcurementCandidate,
  type ProcurementDecisionInput,
} from '@ai-operations/contracts';
import { evaluateProcurementDecision as evaluate } from './procurement';
const url = 'https://example.org/item';
function candidate(id = 'a', price = 90): ProcurementCandidate {
  return {
    id,
    title: 'Headphones',
    productUrl: url,
    merchant: 'Store',
    offer: {
      currency: 'GBP',
      itemPriceMinor: price,
      deliveryMinor: 12,
      requiredAccessoriesMinor: 8,
      mandatoryFeesMinor: 5,
      priceType: 'current_offer',
      sourceUrls: [url],
      observedAt: '2026-12-21T09:00:00Z',
    },
    assessments: ['battery', 'colour'].map((requirementId) => ({
      requirementId,
      result: 'compatible',
      evidenceUrls: [url],
    })),
    reviews: [],
    warrantySummary: 'Unknown',
    returnsSummary: 'Unknown',
    warrantyAndReturnsSourceUrls: [],
    rationale: 'Compare',
  };
}
function input(...candidates: ProcurementCandidate[]): ProcurementDecisionInput {
  return {
    request: {
      item: 'Headphones',
      purpose: 'Commute',
      market: 'UK',
      currency: 'GBP',
      maxTotalCostMinor: 115,
      requiredBy: null,
      requirements: [
        { id: 'battery', kind: 'hard', label: 'Battery life' },
        { id: 'colour', kind: 'preference', label: 'Colour', weight: 50 },
      ],
      existingProducts: [],
    },
    candidates,
    rationale: 'Compare',
  };
}
it('separates best value from preference and orders ties independently of input', () => {
  const a = candidate(),
    b = candidate('b'),
    c = candidate('c', 70),
    d = candidate('d', 70);
  c.assessments[1]!.result = 'unknown';
  d.assessments[1]!.result = 'incompatible';
  const data = input(b, c, d, a);
  const { rankedShortlist, sources, ...decision } = evaluate(data);
  expect(evaluate(input(a, d, c, b))).toEqual(evaluate(data));
  expect(rankedShortlist.map((r) => r.candidateId)).toEqual(['a', 'b', 'c', 'd']);
  expect(decision.selectedCandidateId).toBe('a');
  expect(decision.bestValueCandidateId).toBe('c');
  expect(decision.results[0]).toMatchObject({ rank: 1, totalCostMinor: 115, preferenceScore: 50 });
  expect(decision.results[2]?.preferenceScore).toBe(0);
  expect(decision.rankingReasons.join(' ')).toContain('Colour (unknown, 0)');
  expect(sources[0]?.urls).toEqual([url]);
  expect(procurementDecisionRecordSchema.parse({ ...data, ...decision, version: 1 })).toBeDefined();
});
it.each(['unknown', 'incompatible', 'missing'] as const)('handles %s hard evidence', (state) => {
  const c = candidate();
  if (state === 'missing') c.assessments.shift();
  else c.assessments[0]!.result = state;
  const decision = evaluate(input(c));
  expect(decision.results[0]?.status).toBe(state === 'incompatible' ? 'excluded' : 'unresolved');
  expect(decision.results[0]?.exclusionReasons.join(' ')).toContain('Battery life');
  expect(decision.selectedCandidateId).toBeNull();
  expect(decision.bestValueCandidateId).toBeNull();
});
it.each(['list_price', 'indicative', 'historical', 'current_offer'] as const)(
  'withholds unsupported %s',
  (priceType) => {
    const c = candidate();
    c.offer.priceType = priceType;
    c.offer.sourceUrls = [];
    expect(evaluate(input(c)).results[0]).toMatchObject({
      status: 'unresolved',
      rank: null,
      priceConfidence:
        priceType === 'historical'
          ? 'historical'
          : priceType === 'current_offer'
            ? 'unknown'
            : 'indicative',
    });
  },
);
it('never substitutes zero for missing fees', () => {
  const c = candidate();
  c.offer.mandatoryFeesMinor = null;
  expect(evaluate(input(c)).results[0]).toMatchObject({
    status: 'unresolved',
    totalCostMinor: null,
  });
  Reflect.deleteProperty(c.offer, 'mandatoryFeesMinor');
  expect(evaluate(input(c)).results[0]?.totalCostMinor).toBeNull();
});
it('excludes over budget and rejects overflow', () => {
  expect(evaluate(input(candidate('a', 91))).results[0]?.status).toBe('excluded');
  expect(() => evaluate(input(candidate('a', Number.MAX_SAFE_INTEGER)))).toThrow(
    'Unsafe all-in cost',
  );
});
it('rejects currency changes and repeated assessments', () => {
  const c = candidate();
  c.offer.currency = 'EUR';
  expect(() => evaluate(input(c))).toThrow();
  c.offer.currency = 'GBP';
  c.assessments.push(c.assessments[0]!);
  expect(() => evaluate(input(c))).toThrow();
});
it('keeps conflicting reviews separate and explains unknown risks without changing eligibility', () => {
  const c = candidate();
  const retrievedAt = '2026-12-21T09:00:00Z';
  const review = { retrievedAt, rating: 5, reviewCount: null, summary: 'Battery test' };
  c.reviews = [
    {
      ...review,
      sourceKind: 'manufacturer',
      sourceUrl: url,
      claims: [{ topic: 'battery', stance: 'supports', detail: 'Lasts all day' }],
    },
    {
      ...review,
      sourceKind: 'independent',
      sourceUrl: 'https://review.example.org',
      sampleQuality: 'limited',
      claims: [{ topic: 'battery', stance: 'disputes', detail: 'Lasts two hours' }],
    },
  ];
  c.aftercare = {
    sourceUrl: 'https://example.org/terms',
    retrievedAt,
    warrantyCostMinor: 0,
    returnCostMinor: null,
  };
  c.sellerEvidence = { sourceUrl: 'https://example.org/seller', retrievedAt, quality: 'concerns' };
  const data = input(c);
  const { rankedShortlist, sources, ...decision } = evaluate(data);
  const notes = decision.rankingReasons.join(' ');
  for (const note of [
    'manufacturer sample: unknown',
    'independent sample: limited',
    'Conflicting review claims: battery',
    'Seller Store quality: concerns',
    'Warranty cost (minor units): 0',
    'Return cost (minor units): unknown',
  ])
    expect(notes).toContain(note);
  expect(sources[0]?.urls).toContain(c.sellerEvidence.sourceUrl);
  expect(rankedShortlist).toEqual(evaluate(input(candidate())).rankedShortlist);
  expect(
    procurementDecisionRecordSchema.parse({ ...data, ...decision, version: 1 }).candidates[0]
      ?.reviews,
  ).toEqual(c.reviews);
  c.assessments[0]!.result = 'incompatible';
  expect(evaluate(data).results[0]?.status).toBe('excluded');
});
it('keeps missing terms and seller quality unknown', () => {
  const notes = evaluate(input(candidate())).rankingReasons.join(' ');
  expect(notes).toContain('Seller Store quality: unknown');
  expect(notes).toContain('Warranty cost (minor units): unknown');
  expect(notes).toContain('Review evidence unknown');
});
