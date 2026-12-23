import {
  isPickerTokenUsable,
  type PickerTokenResult,
  validatePickerTokenResponse,
} from './google-picker-token';

type PickerToken = Extract<PickerTokenResult, { ok: true }>;
type PickerTokenAcceptance = { ok: true } | Extract<PickerTokenResult, { ok: false }>;

/** Holds a validated token until its first use, expiry, replacement or cancellation. */
export function createPickerTokenMemory() {
  let token: PickerToken | null = null;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;

  function clear() {
    token = null;
    if (expiryTimer !== undefined) clearTimeout(expiryTimer);
    expiryTimer = undefined;
  }

  function acceptResponse(value: unknown): PickerTokenAcceptance {
    clear();
    const now = Date.now();
    const result = validatePickerTokenResponse(value, now);
    if (!result.ok) return result;
    token = result;
    // Browser timers have a maximum delay. Earlier disposal is safe for very long lifetimes.
    expiryTimer = setTimeout(clear, Math.min(result.expiresAt - now, 2_147_483_647));
    return { ok: true };
  }

  function take(): PickerToken | null {
    const current = token;
    clear();
    // Timers can be delayed while a browser tab is suspended.
    return current && isPickerTokenUsable(current, Date.now()) ? current : null;
  }

  return { acceptResponse, take, clear };
}
