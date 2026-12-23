import { beforeEach, describe, expect, it, vi } from 'vitest';
import { spendData } from './platform-data';

const mocks = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock('./supabase-server', () => ({ createSupabaseServerClient: mocks.createClient }));

describe('recurring cap read', () => {
  const rpc = vi.fn();
  const from = vi.fn();
  beforeEach(() => {
    vi.resetAllMocks();
    from.mockImplementation((table: string) => ({
      select: () => ({
        order: () => ({
          limit: () =>
            table === 'spend_forecasts'
              ? { maybeSingle: async () => ({ data: null, error: null }) }
              : Promise.resolve({ data: [], error: null }),
        }),
      }),
    }));
    mocks.createClient.mockResolvedValue({ from, rpc });
  });

  it('uses the protected read RPC and preserves the decimal string', async () => {
    const cap = { budget_month: '2026-12-01', hard_cap: '1234567890.10', currency: 'GBP' };
    rpc.mockResolvedValue({ data: [cap], error: null });
    expect((await spendData()).recurringCap).toEqual({ data: cap, error: null });
    expect(rpc).toHaveBeenCalledExactlyOnceWith('current_recurring_cap');
    expect(from.mock.calls.map(([table]) => table)).toEqual(['spend_forecasts', 'ai_calls']);
  });

  it('distinguishes absent, invalid and denied reads', async () => {
    rpc.mockResolvedValueOnce({ data: [], error: null });
    expect((await spendData()).recurringCap).toEqual({ data: null, error: null });
    rpc.mockResolvedValueOnce({
      data: [{ budget_month: '2026-12-01', hard_cap: 0, currency: 'GBP' }],
      error: null,
    });
    expect((await spendData()).recurringCap.error).toContain('invalid');
    rpc.mockResolvedValueOnce({ data: null, error: { code: '42501' } });
    expect((await spendData()).recurringCap.error).toContain('could not be loaded');
  });

  it('keeps forecast data available when the Worker precedes the cap RPC migration', async () => {
    const forecast = {
      month: '2026-12-01',
      actual_spend: 1,
      expected_completed: 2,
      original_month_end: 3,
      adjusted_month_end: 4,
      confidence: 'low',
    };
    from.mockImplementation((table: string) => ({
      select: () => ({
        order: () => ({
          limit: () =>
            table === 'spend_forecasts'
              ? { maybeSingle: async () => ({ data: forecast, error: null }) }
              : Promise.resolve({ data: [], error: null }),
        }),
      }),
    }));
    // PostgREST reports a missing function while the prior schema is still serving.
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
    const result = await spendData();
    expect(result.forecast).toEqual({ data: forecast, error: null });
    expect(result.recurringCap).toEqual({
      data: null,
      error: 'Recurring hard cap could not be loaded.',
    });
  });
});
