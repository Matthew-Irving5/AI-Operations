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
