import { expect, it } from 'vitest';
import { normalizeTravelResearchResult } from './travel-research-result.ts';

const reference = {
  userId: '11c0d04b-9514-4ad8-983f-aaf4c21f32f2',
  tripId: 'fd24dd6f-e6da-482a-81c9-dcc7c5279906',
  tripRevision: 1,
};

it.each(['unavailable', 'quota_exhausted', 'timeout'])(
  'preserves a bounded %s failure without claiming a fare or recommendation',
  (reason) => {
    expect(normalizeTravelResearchResult(reference, { status: 'failed', reason })).toEqual({
      status: 'degraded',
      reference,
      reason,
    });
  },
);

it('rejects fabricated or malformed provider results without exposing raw errors', () => {
  for (const result of [
    { status: 'researched', revision: { price: 100 } },
    { status: 'failed', reason: 'quota_exhausted', price: 100 },
    { status: 'failed', reason: 'raw provider error' },
    null,
  ]) {
    expect(normalizeTravelResearchResult(reference, result)).toEqual({
      status: 'degraded',
      reference,
      reason: 'invalid_result',
    });
  }
});
