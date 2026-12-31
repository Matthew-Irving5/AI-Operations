import { beforeEach, expect, it, vi } from 'vitest';
import { GET } from './route';
import { buildArchiveObjectKey, sha256Hex } from '../../../../lib/archive-gateway';
const m = vi.hoisted(() => ({ rpc: vi.fn(), get: vi.fn(), getUser: vi.fn() }));
vi.mock('../../../../lib/supabase-server', () => ({
  createSupabaseServerClient: async () => ({ rpc: m.rpc, auth: { getUser: m.getUser } }),
}));
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: async () => ({
    env: { APP_ENV: 'staging', ARCHIVE_BUCKET: { get: m.get } },
  }),
}));
const userId = '11111111-1111-4111-8111-111111111111';
const gate = '22222222-2222-4222-8222-222222222222';
const bytes = new Uint8Array([1, 0, 2, 255]);
const sha256 = await sha256Hex(bytes);
const receipt = { userId, sha256, bytes: bytes.length, mimeType: 'text/csv' };
const key = buildArchiveObjectKey('staging', userId, sha256, 'sensitive.csv', crypto.randomUUID());
const stored = {
  size: bytes.length,
  customMetadata: { userId, sha256 },
  httpMetadata: { contentType: 'text/csv' },
  arrayBuffer: async () => bytes.buffer,
};
function read(path = key, proof = gate) {
  return GET(
    new Request('https://example.invalid/api/archive/' + path, {
      headers: { 'x-mfa-gate-id': proof },
    }),
    { params: Promise.resolve({ key: path.split('/') }) },
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  m.getUser.mockResolvedValue({ data: { user: { id: userId } } });
  m.rpc.mockResolvedValue({ data: receipt });
  m.get.mockResolvedValue(stored);
});
it('returns the same verified bytes once, without a private filename or credentials', async () => {
  const res = await read();
  expect(res.status).toBe(200);
  expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
  expect(res.headers.get('content-disposition')).toBe('attachment; filename="statement.csv"');
  expect(res.headers.get('content-type')).toBe('text/csv');
  expect(res.headers.get('cache-control')).toContain('no-store');
  const values: string[] = [];
  res.headers.forEach((value, name) => values.push(name, value));
  const headers = values.join(' ');
  for (const value of [gate, userId, sha256, 'sensitive']) expect(headers).not.toContain(value);
  expect(m.rpc).toHaveBeenCalledWith('authorize_archive_download', {
    p_key: key,
    p_request: expect.any(String),
    p_gate: gate,
  });
  m.rpc.mockResolvedValue({ data: null });
  expect((await read()).status).toBe(403);
  expect(m.get).toHaveBeenCalledTimes(1);
});
it('denies absent, expired, unknown and other-owner requests before bucket access', async () => {
  expect((await read(key, '')).status).toBe(403);
  expect(m.rpc).not.toHaveBeenCalled();
  m.rpc.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({ data: null });
  for (const path of [key, key.replace('sensitive', 'unknown'), key.replace(userId, gate)]) {
    const res = await read(path);
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain(path);
  }
  m.getUser.mockResolvedValue({ data: { user: null } });
  expect((await read()).status).toBe(401);
  expect(m.get).not.toHaveBeenCalled();
});
it('does not release missing or corrupt content', async () => {
  m.get
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...stored, arrayBuffer: async () => new Uint8Array(4).buffer });
  for (let i = 0; i < 2; i++) {
    const response = await read();
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ code: 'archive_unavailable' });
  }
});
