import { describe, expect, it } from 'vitest';
import { actualCostSeries, formatActualCost } from './spend-actual-cost';

describe('actual cost presentation', () => {
  it('preserves missing and zero costs through parsing and formatting', () => {
    expect(formatActualCost(null)).toBe('Not reconciled');
    expect(formatActualCost(0)).toBe('$0.00');
    expect(formatActualCost(1.25)).toBe('$1.25');
  });

  it('leaves gaps for unreconciled calls in the actual series', () => {
    expect(actualCostSeries([{ actual: 1 }, { actual: null }, { actual: 0 }])).toMatchObject({
      connectNulls: false,
      data: [1, null, 0],
    });
  });
});
