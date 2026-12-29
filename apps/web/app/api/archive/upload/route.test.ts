import { expect, it, vi } from 'vitest';
import { POST } from './route';
import { sha256Hex } from '../../../../lib/archive-gateway';
import { matchesArchiveGatewayResult } from '../../../../../../supabase/functions/_shared/archive-gateway-contract';
const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: async () => ({
    env: {
      APP_ENV: 'staging',
      FINANCE_ARCHIVE_GATEWAY_SECRET: 'fixture-only',
      ARCHIVE_BUCKET: { put, get },
    },
  }),
}));
const userId = '11111111-1111-4111-8111-111111111111';
const content = new TextEncoder().encode('synthetic');
async function fixture(domain: 'finance' | 'health') {
  const sha256 = await sha256Hex(content);
  const mimeType = domain === 'finance' ? 'text/csv' : 'application/json';
  const filename = domain === 'finance' ? 'test.csv' : 'test.json';
  const headers = {
    'x-archive-secret': 'fixture-only',
    'x-archive-domain': domain,
    'x-user-id': userId,
    'x-file-name': filename,
    'x-content-sha256': sha256,
    'content-type': mimeType,
    'x-archive-bytes': String(content.length),
  };
  const send = (extra: Record<string, string> = {}) =>
    POST(
      new Request('https://example.test/api/archive/upload', {
        method: 'POST',
        body: content,
        headers: { ...headers, ...extra },
      }),
    );
  const stored = {
    size: content.length,
    customMetadata: { sha256, userId },
    httpMetadata: { contentType: mimeType },
    arrayBuffer: async () => content.buffer,
  };
  return {
    send,
    stored,
    input: { domain, userId, sha256, mimeType, filename, bytes: content.length },
  };
}
it.each(['finance', 'health'] as const)(
  'verifies scoped immutable %s bytes and exact replay',
  async (domain) => {
    vi.clearAllMocks();
    const { send, stored, input } = await fixture(domain);
    put.mockResolvedValueOnce({}).mockResolvedValueOnce(null);
    get.mockResolvedValue(stored);
    const result = await (await send()).json();
    expect(matchesArchiveGatewayResult(result, input)).toBe(true);
    expect(result.replay).toBe(false);
    expect(put.mock.calls[0]?.[2].onlyIf.get('If-None-Match')).toBe('*');
    expect(await (await send({ 'x-archive-key': result.key })).json()).toEqual({
      ...result,
      replay: true,
    });
    expect(get).toHaveBeenCalledTimes(2);
    const other = domain === 'finance' ? 'health' : 'finance';
    expect((await send({ 'x-archive-domain': other, 'x-archive-key': result.key })).status).toBe(
      400,
    );
    expect(put).toHaveBeenCalledTimes(2);
  },
);
it('rejects invalid authorization, owner, name, digest and length before any write', async () => {
  vi.clearAllMocks();
  const { send } = await fixture('finance');
  expect((await send({ 'x-archive-secret': 'expired' })).status).toBe(401);
  for (const extra of [
    { 'x-user-id': 'bad' },
    { 'x-file-name': '../bad' },
    { 'x-content-sha256': 'a'.repeat(64) },
    { 'x-archive-bytes': '1' },
  ])
    expect((await send(extra)).status).toBe(400);
  expect(put).not.toHaveBeenCalled();
});
it('never returns a reference for missing or corrupt stored content', async () => {
  const { send, stored } = await fixture('health');
  get.mockResolvedValueOnce(null).mockResolvedValueOnce({
    ...stored,
    arrayBuffer: async () => new Uint8Array(content.length).buffer,
  });
  for (const code of ['missing_object', 'hash_mismatch']) {
    const response = await send();
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ ok: false, requestId: expect.any(String), code });
  }
});
