import { describe, expect, it, vi } from 'vitest';
import { PICKER_GIS_SCRIPT_URL } from './google-picker-gis';
import type { PickerTokenClientConfig } from './google-picker-request';
import { GOOGLE_DRIVE_FILE_SCOPE } from './google-picker-token';
import { createPickerTokenRequester } from './google-picker-token-requester';

describe('Picker GIS request wiring', () => {
  it('prepares the fixed script and starts a scoped request only on the gesture', async () => {
    const script = { src: '', async: false, onload: null as (() => void) | null, onerror: null };
    const requestAccessToken = vi.fn();
    const initTokenClient = vi.fn((_config: PickerTokenClientConfig) => ({ requestAccessToken }));
    const browser = {
      document: {
        createElement: () => script,
        head: { appendChild: vi.fn() },
      },
      google: { accounts: { oauth2: { initTokenClient } } },
    } as unknown as Window;
    const requester = createPickerTokenRequester(browser);
    const onResult = vi.fn();
    const preparation = requester.prepare('public-client-id', onResult);
    expect(script.src).toBe(PICKER_GIS_SCRIPT_URL);
    expect(initTokenClient).not.toHaveBeenCalled();
    script.onload?.();
    const session = await preparation;
    const config = initTokenClient.mock.calls[0]?.[0];
    expect(config).toMatchObject({
      client_id: 'public-client-id',
      scope: GOOGLE_DRIVE_FILE_SCOPE,
      include_granted_scopes: false,
      prompt: 'select_account',
    });
    expect(requestAccessToken).not.toHaveBeenCalled();
    expect(session.start()).toBe(true);
    expect(session.start()).toBe(false);
    expect(requestAccessToken).toHaveBeenCalledOnce();
    config?.callback({
      access_token: 'synthetic-token',
      token_type: 'Bearer',
      expires_in: 60,
      scope: GOOGLE_DRIVE_FILE_SCOPE,
    });
    expect(onResult).toHaveBeenCalledExactlyOnceWith({ ok: true });
    expect(requester.take()).toMatchObject({ accessToken: 'synthetic-token' });
    expect(requester.take()).toBeNull();
    requester.dispose();
  });
});
