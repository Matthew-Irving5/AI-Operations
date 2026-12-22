import { z } from 'zod';

export const GOOGLE_DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

export type PickerTokenResult =
  | { ok: true; accessToken: string; expiresAt: number }
  | {
      ok: false;
      reason: 'denied' | 'revoked' | 'scope_denied' | 'invalid_response' | 'provider_error';
    };

const responseSchema = z.object({
  access_token: z.string().optional(),
  token_type: z.string().optional(),
  expires_in: z.union([z.number(), z.string()]).optional(),
  scope: z.string().optional(),
  error: z.string().optional(),
});

/** Validate a GIS callback without storing or logging its contents. */
export function validatePickerTokenResponse(value: unknown, now: number): PickerTokenResult {
  const parsed = responseSchema.safeParse(value);
  if (!parsed.success || !Number.isSafeInteger(now) || now < 0) {
    return { ok: false, reason: 'invalid_response' };
  }
  const response = parsed.data;
  if (response.error !== undefined) {
    const reason =
      response.error === 'access_denied'
        ? 'denied'
        : response.error === 'invalid_token' || response.error === 'invalid_grant'
          ? 'revoked'
          : response.error === 'invalid_scope'
            ? 'scope_denied'
            : 'provider_error';
    return { ok: false, reason };
  }
  if (
    !response.access_token ||
    !/^[\x21-\x7e]{1,8192}$/.test(response.access_token) ||
    response.token_type?.toLowerCase() !== 'bearer'
  ) {
    return { ok: false, reason: 'invalid_response' };
  }
  if (response.scope?.trim() !== GOOGLE_DRIVE_FILE_SCOPE) {
    return { ok: false, reason: 'scope_denied' };
  }
  const seconds =
    typeof response.expires_in === 'string' && /^\d+$/.test(response.expires_in)
      ? Number(response.expires_in)
      : response.expires_in;
  if (typeof seconds !== 'number' || !Number.isSafeInteger(seconds) || seconds <= 0) {
    return { ok: false, reason: 'invalid_response' };
  }
  const expiresAt = now + seconds * 1000;
  if (!Number.isSafeInteger(expiresAt)) return { ok: false, reason: 'invalid_response' };
  return { ok: true, accessToken: response.access_token, expiresAt };
}

export function isPickerTokenUsable(token: Extract<PickerTokenResult, { ok: true }>, now: number) {
  return Number.isSafeInteger(now) && now >= 0 && now < token.expiresAt;
}
