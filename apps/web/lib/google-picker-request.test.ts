import { describe, expect, it, vi } from 'vitest';
import { GOOGLE_ROLE_SCOPES } from '../../../supabase/functions/_shared/google-account-config';
import { createPickerTokenClientConfig } from './google-picker-request';
import { GOOGLE_DRIVE_FILE_SCOPE } from './google-picker-token';

describe('interactive Picker token client configuration', () => {
  it('requests only the approved Drive-file grant and preserves both callbacks', () => {
    const callback = vi.fn();
    const errorCallback = vi.fn();
    const config = createPickerTokenClientConfig({
      clientId: ' public-client-id ',
      callback,
      errorCallback,
    });
    expect(GOOGLE_ROLE_SCOPES.personal_data_source).toContain(GOOGLE_DRIVE_FILE_SCOPE);
    expect(config).toEqual({
      client_id: 'public-client-id',
      scope: 'https://www.googleapis.com/auth/drive.file',
      include_granted_scopes: false,
      prompt: 'select_account',
      callback,
      error_callback: errorCallback,
    });
    expect(callback).not.toHaveBeenCalled();
    expect(errorCallback).not.toHaveBeenCalled();
  });

  it('rejects a missing client ID or callbacks before configuration is returned', () => {
    const valid = { clientId: 'public-client-id', callback: vi.fn(), errorCallback: vi.fn() };
    for (const invalid of [
      { ...valid, clientId: '  ' },
      { ...valid, callback: undefined },
      { ...valid, errorCallback: undefined },
    ]) {
      expect(() =>
        createPickerTokenClientConfig(
          invalid as unknown as Parameters<typeof createPickerTokenClientConfig>[0],
        ),
      ).toThrow('picker_client_configuration_invalid');
    }
  });
});
