import { GOOGLE_DRIVE_FILE_SCOPE } from './google-picker-token';

export type PickerGisError = Readonly<{
  type: 'popup_failed_to_open' | 'popup_closed' | 'unknown';
}>;

export type PickerTokenClientConfig = Readonly<{
  client_id: string;
  scope: typeof GOOGLE_DRIVE_FILE_SCOPE;
  include_granted_scopes: false;
  prompt: 'select_account';
  callback: (response: unknown) => void;
  error_callback: (error: PickerGisError) => void;
}>;

/** Construct the configuration for a user-initiated Picker token request. */
export function createPickerTokenClientConfig(input: {
  clientId: string;
  callback: PickerTokenClientConfig['callback'];
  errorCallback: PickerTokenClientConfig['error_callback'];
}): PickerTokenClientConfig {
  if (
    typeof input.clientId !== 'string' ||
    !input.clientId.trim() ||
    typeof input.callback !== 'function' ||
    typeof input.errorCallback !== 'function'
  ) {
    throw new TypeError('picker_client_configuration_invalid');
  }
  return {
    client_id: input.clientId.trim(),
    scope: GOOGLE_DRIVE_FILE_SCOPE,
    include_granted_scopes: false,
    prompt: 'select_account',
    callback: input.callback,
    error_callback: input.errorCallback,
  };
}
