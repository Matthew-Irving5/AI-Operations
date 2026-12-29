import { uploadSource } from '../../../../../../supabase/functions/_shared/archive-producer';
import { sha256Hex } from '../../../../lib/archive-gateway';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const context = vi.hoisted(() => vi.fn());
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: context }));

describe('private finance archive gateway authentication', () => {
  const get = vi.fn();
  const put = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    context.mockResolvedValue({
      env: {
        APP_ENV: 'staging',
        FINANCE_ARCHIVE_GATEWAY_SECRET: 'synthetic-backend-secret',
        ARCHIVE_BUCKET: { get, put },
      },
    });
  });

  it('returns a verified acknowledgement to the Finance producer across replay', async () => {
    const text = 'synthetic,1';
    const bytes = new TextEncoder().encode(text);
    const sha256 = await sha256Hex(bytes);
    const userId = '11111111-1111-4111-8111-111111111111';
    get.mockResolvedValue({
      size: bytes.length,
      customMetadata: { userId, sha256 },
      httpMetadata: { contentType: 'text/csv' },
      arrayBuffer: async () => bytes.buffer,
    });
    put.mockResolvedValueOnce({}).mockResolvedValueOnce(null);
    const send = () =>
      uploadSource(
        {
          project: 'https://jqtssfrfocnibffdkqch.supabase.co',
          endpoint:
            'https://ai-operations-staging.ai-operations.workers.dev/api/internal/finance-archive',
          secret: 'synthetic-backend-secret',
        },
        { domain: 'finance', day: '2026-12-29', userId, text, sha256 },
        async (url, init) => POST(new Request(url, init)),
      );
    const created = await send();
    expect(created).toMatchObject({ ok: true, replay: false, sha256, userId, bytes: bytes.length });
    expect(await send()).toEqual({ ...created, replay: true });
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('rejects public and incorrect credentials before accessing storage', async () => {
    for (const secret of [undefined, 'incorrect']) {
      const request = new Request('https://example.invalid/api/internal/finance-archive', {
        method: 'POST',
        headers: secret ? { 'x-archive-secret': secret } : {},
        body: 'synthetic',
      });
      const response = await POST(request);
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ code: 'archive_gateway_unauthorised' });
    }
    expect(get).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });

  it('fails closed when the backend secret is unconfigured', async () => {
    context.mockResolvedValue({ env: { APP_ENV: 'staging', ARCHIVE_BUCKET: { get, put } } });
    const response = await POST(
      new Request('https://example.invalid/api/internal/finance-archive', {
        method: 'POST',
        headers: { 'x-archive-secret': 'synthetic-backend-secret' },
        body: 'synthetic',
      }),
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'archive_gateway_unconfigured' });
    expect(get).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });
});
