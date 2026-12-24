import { describe, expect, it } from 'vitest';
import {
  procurementDecisionRecordSchema as record,
  procurementRequirementSchema,
} from './procurement.ts';

const hard = { kind: 'hard', id: 'battery-life_1', label: 'Battery life' };
const preference = { ...hard, kind: 'preference' };

describe('procurement requirements', () => {
  it('trims a hard requirement label before checking length', () => {
    const label = 'x'.repeat(300);
    expect(procurementRequirementSchema.parse({ ...hard, label: ` ${label} ` })).toEqual({
      ...hard,
      label,
    });
  });

  it.each([1, 100])('accepts preference weight %i', (weight) => {
    const input = { ...preference, weight };
    expect(procurementRequirementSchema.parse(input)).toEqual(input);
  });

  it.each([
    { ...hard, weight: 1 },
    preference,
    { ...preference, weight: 1.5 },
    { ...preference, weight: 0 },
    { ...preference, weight: 101 },
    { ...hard, id: '_invalid' },
    { ...hard, id: 'Invalid' },
    { ...hard, id: 'x'.repeat(65) },
    { ...hard, label: '  ' },
    { ...hard, label: 'x'.repeat(301) },
    { ...hard, extra: true },
    { ...preference, weight: 50, extra: true },
    { ...hard, kind: 'unknown' },
  ])('rejects invalid input %#', (input) => {
    expect(procurementRequirementSchema.safeParse(input).success).toBe(false);
  });
});

const url = 'https://example.org/product';
const time = '2026-12-21T10:00:00+01:00';
const request = {
  item: 'Headphones',
  purpose: 'Commute',
  market: 'UK',
  currency: 'GBP',
  maxTotalCostMinor: 5000,
  requiredBy: null,
  existingProducts: [],
  requirements: [hard, { ...preference, id: 'colour', weight: 10 }],
};
const offer = {
  currency: 'GBP',
  itemPriceMinor: 2000,
  deliveryMinor: 50,
  requiredAccessoriesMinor: 100,
  mandatoryFeesMinor: 0,
  priceType: 'current_offer',
  observedAt: time,
  sourceUrls: [url],
};
const candidate = {
  id: 'a',
  title: 'Headphones',
  productUrl: url,
  merchant: 'Store',
  offer,
  assessments: request.requirements.map((r) => ({
    requirementId: r.id,
    result: 'compatible',
    evidenceUrls: [url],
  })),
  reviews: [
    {
      sourceUrl: url,
      sourceKind: 'independent',
      retrievedAt: time,
      rating: 4,
      reviewCount: 2,
      summary: 'Good',
    },
  ],
  warrantySummary: 'One year',
  returnsSummary: '30 days',
  warrantyAndReturnsSourceUrls: [url],
  rationale: 'Fits',
};
const result = {
  candidateId: 'a',
  status: 'eligible',
  rank: 1,
  totalCostMinor: 2150,
  priceConfidence: 'current_verified',
  preferenceScore: 10,
  exclusionReasons: [],
};
const decision = {
  version: 1,
  request,
  candidates: [candidate],
  results: [result],
  selectedCandidateId: 'a',
  bestValueCandidateId: 'a',
  rankingReasons: ['Within budget'],
  rationale: 'Comparison',
};
const [first, second] = candidate.assessments;
describe('procurement v1', () => {
  it('round trips mixed evidence and preserves unknown all-in cost', () => {
    const data = {
      ...decision,
      candidates: [
        candidate,
        {
          ...candidate,
          id: 'b',
          offer: { ...offer, priceType: 'indicative', observedAt: null, deliveryMinor: null },
        },
      ],
      results: [
        result,
        {
          ...result,
          candidateId: 'b',
          rank: null,
          status: 'unresolved',
          totalCostMinor: null,
          priceConfidence: 'indicative',
        },
      ],
    };
    expect(record.parse(JSON.parse(JSON.stringify(data)))).toEqual(data);
  });
  it.each([
    { requirements: request.requirements.slice(1) },
    { requirements: [hard, hard] },
    { currency: 'gbp' },
    { maxTotalCostMinor: 0 },
    { requiredBy: '2026-02-30' },
    { checkout: true },
  ])('rejects invalid launch %j', (patch) => {
    expect(record.safeParse({ ...decision, request: { ...request, ...patch } }).success).toBe(
      false,
    );
  });
  it.each([
    { currency: 'USD' },
    { itemPriceMinor: -1 },
    { deliveryMinor: Number.MAX_SAFE_INTEGER + 1 },
    { observedAt: null },
    { observedAt: '2026-12-21T10:00:00' },
    { priceType: 'sale' },
    { sourceUrls: ['http://example.org'] },
  ])('rejects invalid offer %j', (patch) => {
    expect(
      record.safeParse({
        ...decision,
        candidates: [{ ...candidate, offer: { ...offer, ...patch } }],
      }).success,
    ).toBe(false);
  });
  it.each([
    { assessments: [first] },
    { assessments: [first, first] },
    { assessments: [first, { ...second, requirementId: 'extra' }] },
    { productUrl: 'https://user:pass@example.org' },
    { reviews: Array(21).fill(candidate.reviews[0]) },
    { purchase: true },
  ])('rejects invalid candidate %#', (patch) => {
    expect(
      record.safeParse({ ...decision, candidates: [{ ...candidate, ...patch }] }).success,
    ).toBe(false);
  });
  it.each([
    { version: 2 },
    { candidates: [candidate, candidate], results: [result, result] },
    { results: [{ ...result, totalCostMinor: 2000 }] },
    { bestValueCandidateId: 'missing' },
    { action: 'buy' },
  ])('rejects inconsistent record %#', (patch) => {
    expect(record.safeParse({ ...decision, ...patch }).success).toBe(false);
  });
  it.each([
    ['unknown', 'unresolved'],
    ['incompatible', 'excluded'],
  ])('preserves %s hard evidence', (outcome, status) => {
    const candidates = [{ ...candidate, assessments: [{ ...first, result: outcome }, second] }];
    const data = {
      ...decision,
      candidates,
      selectedCandidateId: null,
      bestValueCandidateId: null,
      results: [{ ...result, rank: null, status }],
    };
    expect(record.safeParse(data).success).toBe(true);
    expect(record.safeParse({ ...data, selectedCandidateId: 'a' }).success).toBe(false);
    expect(record.safeParse({ ...decision, candidates }).success).toBe(false);
  });
});
it.each([
  { priceType: 'list_price' },
  { priceType: 'historical' },
  { priceType: 'indicative' },
  { sourceUrls: [] },
])('requires current sourced prices for eligibility %#', (patch) => {
  const candidates = [{ ...candidate, offer: { ...offer, ...patch } }];
  expect(record.safeParse({ ...decision, candidates }).success).toBe(false);
  expect(
    record.safeParse({
      ...decision,
      candidates,
      results: [{ ...result, rank: null, status: 'unresolved', priceConfidence: 'unknown' }],
      selectedCandidateId: null,
      bestValueCandidateId: null,
    }).success,
  ).toBe(true);
});
it('rejects unsupported claims, unsafe aftercare costs and invalid seller sources', () => {
  const evidence = { sourceUrl: url, retrievedAt: time };
  for (const patch of [
    {
      reviews: [
        {
          ...candidate.reviews[0],
          claims: [{ topic: 'fit', stance: 'guaranteed', detail: 'Fits' }],
        },
      ],
    },
    { aftercare: { ...evidence, returnCostMinor: -1, warrantyCostMinor: null } },
    { sellerEvidence: { ...evidence, sourceUrl: 'http://example.org', quality: 'verified' } },
  ])
    expect(
      record.safeParse({ ...decision, candidates: [{ ...candidate, ...patch }] }).success,
    ).toBe(false);
});
