import { describe, expect, it, vi } from 'vitest';
import { spendData } from './platform-data';

vi.mock('./supabase-server', () => ({
  createSupabaseServerClient: async () => ({
    rpc: async () => ({ data: [], error: null }),
    from: (table: string) => ({
      select: () => ({
        order: () => ({
          limit: () =>
            table === 'spend_forecasts'
              ? { maybeSingle: async () => ({ data: null, error: null }) }
              : Promise.resolve({
                  data: [
                    {
                      id: '00000000-0000-4000-8000-000000000001',
                      model_id: 'fixture-model',
                      actual_cost: null,
                      estimated_cost: '0.25',
                      status: 'reserved',
                      created_at: '2026-12-01T12:00:00Z',
                    },
                    {
                      id: '00000000-0000-4000-8000-000000000002',
                      model_id: 'fixture-model',
                      actual_cost: 0,
                      estimated_cost: '0.00',
                      status: 'succeeded',
                      created_at: '2026-12-01T11:00:00Z',
                    },
                  ],
                  error: null,
                }),
        }),
      }),
    }),
  }),
}));

describe('spend call actual cost', () => {
  it('preserves unreconciled costs separately from a reconciled zero', async () => {
    const { calls } = await spendData();
    expect(calls.error).toBeNull();
    expect(calls.data.map((call) => call.actual_cost)).toEqual([null, 0]);
  });
});
