import { describe, expect, it } from 'vitest';
import {
  GOOGLE_DRIVE_FILE_SCOPE,
  isPickerTokenUsable,
  validatePickerTokenResponse,
} from './google-picker-token';

const response = {
  access_token: 'synthetic-access-token',
  token_type: 'Bearer',
  expires_in: 60,
  scope: GOOGLE_DRIVE_FILE_SCOPE,
};

describe('ephemeral Picker token response', () => {
  it('returns only the in-memory token and expiry, and expires at the boundary', () => {
    const token = validatePickerTokenResponse({ ...response, refresh_token: 'discarded' }, 1000);
    expect(token).toEqual({ ok: true, accessToken: 'synthetic-access-token', expiresAt: 61_000 });
    if (!token.ok) throw new Error('Expected a valid fixture');
    expect(isPickerTokenUsable(token, 60_999)).toBe(true);
    expect(isPickerTokenUsable(token, 61_000)).toBe(false);
  });

  it.each([
    [{ error: 'access_denied' }, 'denied'],
    [{ error: 'invalid_grant' }, 'revoked'],
    [{ error: 'invalid_token' }, 'revoked'],
    [{ error: 'invalid_scope' }, 'scope_denied'],
    [{ error: 'other', error_description: 'discarded' }, 'provider_error'],
    [{ ...response, scope: 'https://www.googleapis.com/auth/drive' }, 'scope_denied'],
    [{ ...response, scope: `${GOOGLE_DRIVE_FILE_SCOPE} extra` }, 'scope_denied'],
    [{ ...response, expires_in: 0 }, 'invalid_response'],
    [{ ...response, expires_in: 'bad' }, 'invalid_response'],
    [{ ...response, access_token: 'bad\ntoken' }, 'invalid_response'],
    [{ ...response, token_type: 'other' }, 'invalid_response'],
    [null, 'invalid_response'],
  ])('rejects invalid responses without returning credentials', (input, reason) => {
    expect(validatePickerTokenResponse(input, 1000)).toEqual({ ok: false, reason });
  });

  it('accepts numeric string lifetimes and rejects unsafe expiry arithmetic', () => {
    expect(validatePickerTokenResponse({ ...response, expires_in: '60' }, 1000)).toEqual({
      ok: true,
      accessToken: 'synthetic-access-token',
      expiresAt: 61_000,
    });
    expect(
      validatePickerTokenResponse({ ...response, expires_in: Number.MAX_SAFE_INTEGER }, 1000),
    ).toEqual({ ok: false, reason: 'invalid_response' });
  });
});
