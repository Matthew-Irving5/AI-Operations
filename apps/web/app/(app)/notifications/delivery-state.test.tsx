import { it, expect, vi } from 'vitest';
import { deliveryStateData, deliveryActionData } from '../../../lib/platform-data';
const { rpc, getUser, from } = vi.hoisted(() => ({
  rpc: vi.fn(),
  getUser: vi.fn(),
  from: vi.fn(),
}));
vi.mock('../../../lib/supabase-server', () => ({
  createSupabaseServerClient: async () => ({ rpc, auth: { getUser }, from }),
}));
const owner = '11111111-1111-4111-8111-111111111111';
const action = '22222222-2222-4222-8222-222222222222';
const time = '2026-09-10T00:00:00Z';
const row = {
  owner_id: owner,
  notification_id: owner,
  delivery_status: 'sent',
  recorded_at: time,
  sent_at: time,
  provider_message_id: 'm1',
  provider_thread_id: 't1',
  action_id: action,
  conversation_id: null,
  run_id: null,
  report_id: owner,
};
getUser.mockResolvedValue({ data: { user: { id: owner } } });
it.each([
  ['sent', 'Sent'],
  ['pending', 'Pending'],
  ['queued', 'Pending'],
  ['sending', 'Pending'],
  ['dead_letter', 'Failed'],
  ['failed', 'Failed'],
  ['uncertain', 'Unconfirmed'],
  ['unknown', 'Unconfirmed'],
])('reads %s without unread writes', async (status, label) => {
  rpc.mockResolvedValueOnce({
    data: [{ ...row, delivery_status: status, last_error: 'private', url: '?token=private' }],
  });
  const result = await deliveryStateData();
  expect(result.data[0]).toMatchObject({
    delivery_status: label,
    actionHref: '/actions/' + action,
  });
  expect(JSON.stringify(result)).not.toContain('private');
  expect(rpc).toHaveBeenLastCalledWith('owned_delivery_state');
  expect(from).not.toHaveBeenCalled();
});
it('never confirms a sent row without a receipt', async () => {
  rpc.mockResolvedValueOnce({ data: [{ ...row, provider_message_id: null }] });
  expect((await deliveryStateData()).data[0]?.delivery_status).toBe('Unconfirmed');
});
it.each([
  { owner_id: action },
  { action_id: '?token=private' },
  { provider_thread_id: 'https://example.test/?token=private' },
])('rejects foreign or unsafe data', async (extra) => {
  rpc.mockResolvedValueOnce({ data: [{ ...row, ...extra }] });
  expect(await deliveryStateData()).toEqual({ data: [], error: expect.any(String) });
});
it('returns a safe permission error', async () => {
  rpc.mockResolvedValueOnce({ error: { code: '42501', message: 'private' } });
  expect(await deliveryStateData()).toEqual({
    data: [],
    error: 'Delivery status requires verification.',
  });
});
it('resolves only the linked canonical action for this owner', async () => {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi
      .fn()
      .mockResolvedValue({ data: { id: action, title: 'Review', status: 'proposed' } }),
  };
  from.mockReturnValueOnce(query);
  expect(await deliveryActionData('../private')).toBeNull();
  expect(await deliveryActionData(action)).toMatchObject({ id: action });
  expect(from).toHaveBeenCalledExactlyOnceWith('actions');
  expect(query.eq.mock.calls).toEqual([
    ['user_id', owner],
    ['id', action],
  ]);
});
