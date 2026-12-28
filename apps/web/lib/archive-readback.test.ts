import { describe, expect, it, vi } from 'vitest';
import { sha256Hex } from './archive-gateway';
import { verifyArchiveObject } from './archive-readback';

const content = new TextEncoder().encode('synthetic archive');
const userId = '11111111-1111-4111-8111-111111111111';
const key = `prod/${userId}/finance/2026/12/27/statement/ab/object-statement.csv`;

async function fixture() {
  const sha256 = await sha256Hex(content);
  const expected = {
    environment: 'production' as const,
    userId,
    sha256,
    bytes: content.length,
    mimeType: 'text/csv',
  };
  const object = {
    size: content.length,
    customMetadata: { userId, sha256 },
    httpMetadata: { contentType: 'text/csv' },
    arrayBuffer: async () => new Uint8Array(content).buffer,
  };
  return { expected, object };
}

describe('private archive read-back', () => {
  it('returns a reference only after verifying stored bytes and metadata', async () => {
    const { expected, object } = await fixture();
    const get = vi.fn().mockResolvedValue(object);
    expect(await verifyArchiveObject({ get }, key, expected)).toEqual({
      ok: true,
      key,
      userId,
      sha256: expected.sha256,
      bytes: content.length,
      mimeType: 'text/csv',
    });
    expect(get).toHaveBeenCalledWith(key);
  });

  it('rejects missing, corrupt, mismatched or unreadable objects', async () => {
    const { expected, object } = await fixture();
    const cases = [
      [null, 'missing_object'],
      [{ ...object, size: object.size + 1 }, 'length_mismatch'],
      [
        { ...object, customMetadata: { ...object.customMetadata, userId: 'other' } },
        'metadata_mismatch',
      ],
      [{ ...object, httpMetadata: { contentType: 'text/plain' } }, 'metadata_mismatch'],
      [{ ...object, arrayBuffer: async () => new Uint8Array(1).buffer }, 'length_mismatch'],
      [
        { ...object, arrayBuffer: async () => new Uint8Array(content.length).buffer },
        'hash_mismatch',
      ],
    ] as const;
    for (const [stored, code] of cases) {
      expect(await verifyArchiveObject({ get: async () => stored }, key, expected)).toEqual({
        ok: false,
        code,
      });
    }
    expect(
      await verifyArchiveObject(
        {
          get: async () => {
            throw new Error('private');
          },
        },
        key,
        expected,
      ),
    ).toEqual({ ok: false, code: 'read_failed' });
  });

  it('rejects wrong owner and over-limit expectations before accessing R2', async () => {
    const { expected } = await fixture();
    const get = vi.fn();
    expect(await verifyArchiveObject({ get }, key.replace(userId, 'other'), expected)).toEqual({
      ok: false,
      code: 'invalid_scope',
    });
    expect(await verifyArchiveObject({ get }, key, { ...expected, bytes: 1_000_001 })).toEqual({
      ok: false,
      code: 'invalid_scope',
    });
    expect(get).not.toHaveBeenCalled();
  });
});
