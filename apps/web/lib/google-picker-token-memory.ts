import {
  isPickerTokenUsable,
  type PickerTokenResult,
  validatePickerTokenResponse,
} from './google-picker-token';

type PickerToken = Extract<PickerTokenResult, { ok: true }>;
type PickerTokenAcceptance =
  | { ok: true }
  | Extract<PickerTokenResult, { ok: false }>
  | { ok: false; reason: 'stale_response' | 'expired' };

/** Holds a validated token until its first use, expiry, replacement or cancellation. */
export function createPickerTokenMemory() {
  let token: PickerToken | null = null;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;

  function clear() {
    generation += 1;
    token = null;
    if (expiryTimer !== undefined) clearTimeout(expiryTimer);
    expiryTimer = undefined;
  }

  function beginRequest() {
    clear();
    const requestGeneration = generation;
    const startedAt = Date.now();
    let responded = false;
    return {
      acceptResponse(value: unknown): PickerTokenAcceptance {
        if (generation !== requestGeneration || responded) {
          return { ok: false, reason: 'stale_response' };
        }
        responded = true;
        // The response may arrive long after the provider issued the token.
        const result = validatePickerTokenResponse(value, startedAt);
        if (!result.ok) {
          clear();
          return result;
        }
        const now = Date.now();
        if (now < startedAt || !isPickerTokenUsable(result, now)) {
          clear();
          return { ok: false, reason: 'expired' };
        }
        token = result;
        // Browser timers have a maximum delay. Earlier disposal is safe for very long lifetimes.
        expiryTimer = setTimeout(
          () => {
            if (generation === requestGeneration) clear();
          },
          Math.min(result.expiresAt - now, 2_147_483_647),
        );
        return { ok: true };
      },
      cancel() {
        if (generation === requestGeneration) clear();
      },
    };
  }

  function take(): PickerToken | null {
    const current = token;
    if (!current) return null;
    clear();
    // Timers can be delayed while a browser tab is suspended.
    return current && isPickerTokenUsable(current, Date.now()) ? current : null;
  }

  return { beginRequest, take, clear };
}
