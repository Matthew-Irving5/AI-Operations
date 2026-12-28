import { describe, expect, it, vi } from 'vitest';
import { buildArchiveObjectKey, sha256Hex } from './archive-gateway';
import { isArchiveReplayKey, storeImmutableArchive } from './archive-immutable';

const userId = '11111111-1111-4111-8111-111111111111';
const objectId = '22222222-2222-4222-8222-222222222222';
const content = new TextEncoder().encode('synthetic statement');

async function fixture() {
  const sha256 = await sha256Hex(content);
  const expected = {
    environment: 'production' as const,
    userId,
    sha256,
    bytes: content.length,
    mimeType: 'text/csv',
    filename: 'statement.csv',
  };
  const key = buildArchiveObjectKey(
    'production',
    userId,
    sha256,
    expected.filename,
    objectId,
    new Date('2026-12-27T00:00:00Z'),
  );
  return { expected, key };
}

describe('immutable archive replay', () => {
  it('accepts only the canonical owner, digest, filename and valid date', async () => {
    const { expected, key } = await fixture();
    expect(
      isArchiveReplayKey(key, expected.environment, userId, expected.sha256, expected.filename),
    ).toBe(true);
    for (const invalid of [
      key.replace(userId, 'other'),
      key.replace('/12/27/', '/02/30/'),
      key.replace('/statement/', '/other/'),
      key.replace('statement.csv', 'other.csv'),
      key + '/extra',
    ]) {
      expect(
        isArchiveReplayKey(
          invalid,
          expected.environment,
          userId,
          expected.sha256,
          expected.filename,
        ),
      ).toBe(false);
    }
    expect(
      isArchiveReplayKey(key, expected.environment, userId, 'ff'.repeat(32), expected.filename),
    ).toBe(false);
  });

  it('conditionally creates once and verifies the original bytes on replay', async () => {
    const { expected, key } = await fixture();
    let stored: {
      size: number;
      customMetadata: Record<string, string>;
      httpMetadata: { contentType: string };
      arrayBuffer(): Promise<ArrayBuffer>;
    } | null = null;
    const put = vi.fn(
      async (
        _key: string,
        bytes: Uint8Array,
        options: {
          onlyIf: Headers;
          customMetadata: Record<string, string>;
          httpMetadata: { contentType: string };
        },
      ) => {
        expect(options.onlyIf.get('If-None-Match')).toBe('*');
        if (stored) return null;
        stored = {
          size: bytes.length,
          customMetadata: options.customMetadata,
          httpMetadata: options.httpMetadata,
          arrayBuffer: async () => new Uint8Array(bytes).buffer,
        };
        return {};
      },
    );
    const bucket = { put, get: async () => stored };
    const first = await storeImmutableArchive(bucket, key, content, expected, 'first');
    const second = await storeImmutableArchive(bucket, key, content, expected, 'second');
    expect(first.verified.ok).toBe(true);
    expect(first.replay).toBe(false);
    expect(second.verified).toEqual(first.verified);
    expect(second.replay).toBe(true);
    expect((await bucket.get())?.customMetadata.requestId).toBe('first');
    const invalid = await storeImmutableArchive(
      bucket,
      key,
      new Uint8Array(content.length),
      expected,
      'third',
    );
    expect(invalid.verified).toEqual({ ok: false, code: 'invalid_upload' });
    expect(put).toHaveBeenCalledTimes(2);
  });

  it('rejects an existing corrupt or missing object without replacing it', async () => {
    const { expected, key } = await fixture();
    const put = vi.fn(async () => null);
    const missing = await storeImmutableArchive(
      { put, get: async () => null },
      key,
      content,
      expected,
      'request',
    );
    expect(missing.verified).toEqual({ ok: false, code: 'missing_object' });
    const corrupt = await storeImmutableArchive(
      {
        put,
        get: async () => ({
          size: content.length,
          customMetadata: { userId, sha256: expected.sha256 },
          httpMetadata: { contentType: 'text/csv' },
          arrayBuffer: async () => new Uint8Array(content.length).buffer,
        }),
      },
      key,
      content,
      expected,
      'request',
    );
    expect(corrupt.verified).toEqual({ ok: false, code: 'hash_mismatch' });
  });
});
