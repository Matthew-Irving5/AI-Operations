import { describe, expect, it, vi } from 'vitest';
import { PICKER_GIS_SCRIPT_URL, preparePickerTokenClient } from './google-picker-gis';
import { GOOGLE_DRIVE_FILE_SCOPE } from './google-picker-token';

function browserFixture() {
  const scripts: Array<{
    src: string;
    async: boolean;
    onload: (() => void) | null;
    onerror: (() => void) | null;
    remove: ReturnType<typeof vi.fn>;
  }> = [];
  const requestAccessToken = vi.fn();
  const initTokenClient = vi.fn(() => ({ requestAccessToken }));
  const browser = {
    document: {
      createElement: vi.fn(() => ({
        src: '',
        async: false,
        onload: null,
        onerror: null,
        remove: vi.fn(),
      })),
      head: { appendChild: (script: (typeof scripts)[number]) => scripts.push(script) },
    },
    google: { accounts: { oauth2: { initTokenClient } } },
  };
  return {
    browser,
    window: browser as unknown as Window,
    scripts,
    initTokenClient,
    requestAccessToken,
  };
}

const input = { clientId: 'public-client-id', callback: vi.fn(), errorCallback: vi.fn() };

describe('on-demand Picker GIS preparation', () => {
  it('loads only the documented GIS script once and prepares the scoped client without requesting a token', async () => {
    const fixture = browserFixture();
    const first = preparePickerTokenClient(input, fixture.window);
    const second = preparePickerTokenClient(input, fixture.window);
    expect(fixture.scripts).toHaveLength(1);
    expect(fixture.scripts[0]).toMatchObject({ src: PICKER_GIS_SCRIPT_URL, async: true });
    fixture.scripts[0]?.onload?.();
    await expect(first).resolves.toEqual({ requestAccessToken: fixture.requestAccessToken });
    await second;
    expect(fixture.initTokenClient).toHaveBeenCalledWith(
      expect.objectContaining({
        client_id: input.clientId,
        scope: GOOGLE_DRIVE_FILE_SCOPE,
        include_granted_scopes: false,
        callback: input.callback,
        error_callback: input.errorCallback,
      }),
    );
    expect(fixture.requestAccessToken).not.toHaveBeenCalled();
  });

  it('removes failed scripts and permits an explicit retry', async () => {
    const fixture = browserFixture();
    const failed = preparePickerTokenClient(input, fixture.window);
    fixture.scripts[0]?.onerror?.();
    await expect(failed).rejects.toThrow('picker_gis_load_failed');
    expect(fixture.scripts[0]?.remove).toHaveBeenCalledOnce();
    const retry = preparePickerTokenClient(input, fixture.window);
    expect(fixture.scripts).toHaveLength(2);
    fixture.scripts[1]?.onload?.();
    await retry;
  });

  it('rejects missing initializers and validates configuration before loading', async () => {
    const fixture = browserFixture();
    await expect(
      preparePickerTokenClient({ ...input, clientId: '' }, fixture.window),
    ).rejects.toThrow('picker_client_configuration_invalid');
    expect(fixture.scripts).toHaveLength(0);
    Reflect.deleteProperty(fixture.browser, 'google');
    const missing = preparePickerTokenClient(input, fixture.window);
    fixture.scripts[0]?.onload?.();
    await expect(missing).rejects.toThrow('picker_gis_unavailable');
    expect(fixture.initTokenClient).not.toHaveBeenCalled();
  });
});
