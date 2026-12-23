import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPickerTokenMemory } from './google-picker-token-memory';
import { GOOGLE_DRIVE_FILE_SCOPE } from './google-picker-token';

const response = {
  access_token: 'synthetic-token',
  token_type: 'Bearer',
  expires_in: 60,
  scope: GOOGLE_DRIVE_FILE_SCOPE,
};

afterEach(() => {
  vi.useRealTimers();
});

describe('in-memory Picker token lifecycle', () => {
  it('returns a validated token once and clears the expiry timer', () => {
    vi.useFakeTimers({ now: 1000 });
    const memory = createPickerTokenMemory();
    expect(memory.acceptResponse(response)).toEqual({ ok: true });
    expect(vi.getTimerCount()).toBe(1);
    expect(memory.take()).toEqual({ ok: true, accessToken: 'synthetic-token', expiresAt: 61_000 });
    expect(memory.take()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('discards expired tokens even when the timer has been delayed', () => {
    vi.useFakeTimers({ now: 1000 });
    const memory = createPickerTokenMemory();
    memory.acceptResponse(response);
    vi.setSystemTime(61_000);
    expect(memory.take()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('disposes of a token on expiry without a consumer', () => {
    vi.useFakeTimers({ now: 1000 });
    const memory = createPickerTokenMemory();
    memory.acceptResponse(response);
    vi.advanceTimersByTime(60_000);
    expect(vi.getTimerCount()).toBe(0);
    expect(memory.take()).toBeNull();
  });

  it('clears previous tokens on cancellation or a rejected replacement', () => {
    vi.useFakeTimers({ now: 1000 });
    const memory = createPickerTokenMemory();
    memory.acceptResponse(response);
    memory.clear();
    expect(memory.take()).toBeNull();
    memory.acceptResponse(response);
    expect(memory.acceptResponse({ error: 'invalid_grant' })).toEqual({
      ok: false,
      reason: 'revoked',
    });
    expect(memory.take()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps a replacement until its own expiry', () => {
    vi.useFakeTimers({ now: 1000 });
    const memory = createPickerTokenMemory();
    memory.acceptResponse(response);
    vi.advanceTimersByTime(30_000);
    memory.acceptResponse({ ...response, access_token: 'synthetic-replacement' });
    vi.advanceTimersByTime(30_000);
    expect(memory.take()).toMatchObject({
      accessToken: 'synthetic-replacement',
      expiresAt: 91_000,
    });
  });
});
