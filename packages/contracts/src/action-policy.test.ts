import { describe, expect, it } from 'vitest';
import { canonicalActionTypeSchema } from './action-policy.ts';

describe('canonical action types', () => {
  const supported = [
    'google_calendar_event_create',
    'google_calendar_event_update',
    'google_calendar_event_delete',
    'google_task_create',
    'google_task_update',
    'google_task_complete',
    'google_task_delete',
    'local_worker_manifest_mutation',
    'review_prompt_promotion',
  ];

  it('exposes only the nine supported actions', () => {
    expect(new Set(canonicalActionTypeSchema.options)).toEqual(new Set(supported));
  });

  it.each(supported)('accepts %s unchanged', (action) => {
    expect(canonicalActionTypeSchema.parse(action)).toBe(action);
  });

  it.each([
    'financial_transaction_execute',
    'investment_execution',
    'travel_booking_execute',
    'product_purchase_execute',
    'unsupported_professional_outreach',
    '',
    '   ',
    'unknown',
    'google_calendar_event_complete',
    'google_task_create ',
  ])('rejects %j', (action) => {
    expect(canonicalActionTypeSchema.safeParse(action).success).toBe(false);
  });
});
