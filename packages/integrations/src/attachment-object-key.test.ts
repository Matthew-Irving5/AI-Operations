import { describe, expect, it } from 'vitest';
import { attachmentObjectKey } from './attachment-object-key';

const identity = {
  environment: 'production' as const,
  userId: '11111111-1111-4111-8111-000000000001',
  sourceObjectId: '22222222-2222-4222-8222-000000000002',
  capturedAt: '2026-12-27T01:00:00+02:00',
  sha256: 'ab'.repeat(32),
};

describe('private attachment object key', () => {
  it('reuses the canonical identity for duplicates and scopes keys to the owner', () => {
    const key = attachmentObjectKey(identity);
    expect(key).toBe(
      'prod/11111111-1111-4111-8111-000000000001/conversations/2026/12/26/attachment/ab/22222222-2222-4222-8222-000000000002-attachment-' +
        'ab'.repeat(32),
    );
    expect(attachmentObjectKey({ ...identity })).toBe(key);
    expect(attachmentObjectKey({ ...identity, sha256: 'ac'.repeat(32) })).not.toBe(key);
    expect(
      attachmentObjectKey({ ...identity, userId: '11111111-1111-4111-8111-000000000003' }),
    ).not.toBe(key);
  });

  it('rejects invalid identities before a key can be used', () => {
    for (const invalid of [
      { ...identity, userId: '../other' },
      { ...identity, sourceObjectId: '../file' },
      { ...identity, sha256: 'abc' },
      { ...identity, capturedAt: 'invalid' },
    ]) {
      expect(() => attachmentObjectKey(invalid)).toThrow('invalid_attachment_object_identity');
    }
  });
});
