import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';
import { expect, it } from 'vitest';
import { SpendCostBreakdown } from './spend-cost-breakdown';

it('renders exact costs, scope and unavailable lookup states', () => {
  const group = {
    label: 'finance',
    actual: '$0.000001',
    estimated: '$0.10',
    unreconciled: 1,
    calls: 2,
  };
  const html = renderToStaticMarkup(
    <SpendCostBreakdown
      breakdown={{ data: { models: [group], managers: [group] }, error: null }}
    />,
  );
  expect(html).toContain('Up to 50 most recent calls');
  expect(html).toContain('By run manager');
  expect(html).toContain('$0.000001');
  expect(html).toContain('1 unreconciled');
  const error = renderToStaticMarkup(
    <SpendCostBreakdown
      breakdown={{ data: null, error: 'Spend breakdown could not be loaded.' }}
    />,
  );
  expect(error).toContain('role="alert"');
});
