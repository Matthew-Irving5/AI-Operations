// Synthetic structured provider responses. No network or real account data.
const verified = {
  promotionState: 'open',
  stateVerification: 'verified',
  merchantTerms: [{ text: 'UK purchases only', verification: 'verified' }],
  offer: {
    id: '00000000-0000-4000-8000-000000000011',
    sourceUrl: 'https://example.com/synthetic-offer',
    sourceAuthority: 'primary',
    observedAt: '2026-07-01T10:00:00Z',
    deadline: '2026-08-01T10:00:00Z',
    conditions: ['Meet minimum spend'],
    rewardMinor: 10000,
    costsMinor: 500,
    probabilityBps: 10000,
    currency: 'GBP',
    effort: 'low',
    risk: 'low',
    uncertainty: 'low',
    nextAction: 'review_terms',
    requirements: [
      {
        key: 'terms',
        result: 'pass',
        verification: 'verified',
        evidenceIds: ['00000000-0000-4000-8000-000000000012'],
      },
    ],
  },
} as const;

export const financeProviderFixture = {
  verified,
  invalid: { ...verified, offer: { ...verified.offer, rewardMinor: -1 } },
  indicative: { ...verified, stateVerification: 'unverified' },
} as const;
