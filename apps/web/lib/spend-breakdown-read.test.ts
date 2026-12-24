import { beforeEach, describe, expect, it, vi } from 'vitest';
import { spendData } from './platform-data';

const mocks = vi.hoisted(() => ({ detail: vi.fn(), select: vi.fn() }));
const id = '00000000-0000-4000-8000-000000000001';

vi.mock('./supabase-server', () => ({
  createSupabaseServerClient: async () => ({
    rpc: async () => ({ data: [], error: null }),
    from: (table: string) => ({
      select: (fields: string) => {
        mocks.select(table, fields);
        if (fields.includes('actual_cost_text')) return { in: mocks.detail };
        return {
          order: () => ({
            limit: () =>
              table === 'spend_forecasts'
                ? { maybeSingle: async () => ({ data: null, error: null }) }
                : Promise.resolve({
                    data: [
                      {
                        id,
                        model_id: 'model-id',
                        actual_cost: 0,
                        estimated_cost: 1,
                        status: 'succeeded',
                        created_at: '2026-12-01T00:00:00Z',
                      },
                    ],
                    error: null,
                  }),
          }),
        };
      },
    }),
  }),
}));

describe('spend breakdown read', () => {
  beforeEach(() => vi.resetAllMocks());

  it('uses exact text amounts and the same history IDs', async () => {
    mocks.detail.mockResolvedValue({
      data: [
        {
          id,
          actual_cost_text: '0.000001',
          estimated_cost_text: '1.000000',
          model_id: '00000000-0000-4000-8000-000000000010',
          workflow_runs: { workflow_definitions: { managers: { code: 'finance' } } },
        },
      ],
      error: null,
    });
    const result = await spendData();
    expect(result.breakdown.data?.models[0]?.actual).toBe('$0.000001');
    expect(mocks.detail).toHaveBeenCalledWith('id', [id]);
    expect(mocks.select).toHaveBeenCalledWith(
      'ai_calls',
      'id,model_id,actual_cost_text:actual_cost::text,estimated_cost_text:estimated_cost::text,workflow_runs(workflow_definitions(managers(code)))',
    );
  });

  it('keeps history available if attribution is denied or fails', async () => {
    mocks.detail.mockResolvedValueOnce({ data: null, error: { code: '42501' } });
    let result = await spendData();
    expect(result.calls.data).toHaveLength(1);
    expect(result.breakdown.error).toContain('could not be loaded');
    mocks.detail.mockRejectedValueOnce(new Error('network'));
    result = await spendData();
    expect(result.calls.data).toHaveLength(1);
    expect(result.breakdown.error).toContain('could not be loaded');
  });
});
