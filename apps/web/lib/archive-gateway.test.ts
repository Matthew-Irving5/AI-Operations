import { describe, expect, it } from 'vitest';
import {
  buildArchiveObjectKey,
  constantTimeEqual,
  sanitizeArchiveFilename,
  parseArchiveUploadMetadata,
  MAX_ARCHIVE_BYTES,
} from './archive-gateway';

describe('archive gateway contracts', () => {
  it('compares secrets without accepting a different value', () => {
    expect(constantTimeEqual('gateway-secret', 'gateway-secret')).toBe(true);
    expect(constantTimeEqual('gateway-secret', 'wrong-secret')).toBe(false);
    expect(constantTimeEqual('gateway-secret', '')).toBe(false);
  });

  it('sanitizes filenames before putting them in an object key', () => {
    expect(sanitizeArchiveFilename('../bank statement.csv')).toBe('.._bank_statement.csv');
  });

  it('creates environment-scoped, date-partitioned finance keys', () => {
    expect(
      buildArchiveObjectKey(
        'production',
        '11111111-1111-4111-8111-111111111111',
        'abcdef1234567890',
        'statement.csv',
        'object-1',
        new Date('2026-09-24T12:00:00Z'),
      ),
    ).toBe(
      'prod/11111111-1111-4111-8111-111111111111/finance/2026/09/24/statement/ab/object-1-statement.csv',
    );
  });
});

describe('private archive upload metadata', () => {
  const metadata = {
    environment: 'production',
    userId: '11111111-1111-4111-8111-111111111111',
    sha256: 'AB'.repeat(32),
    filename: 'statement.csv',
    mimeType: 'text/csv',
    bytes: MAX_ARCHIVE_BYTES,
  };

  it('normalizes the digest and rejects unsafe or out-of-bound requests', () => {
    expect(parseArchiveUploadMetadata(metadata)).toEqual({ ...metadata, sha256: 'ab'.repeat(32) });
    for (const change of [
      { userId: '../other' },
      { sha256: 'abc' },
      { filename: '../statement.csv' },
      { filename: 'folder\\statement.csv' },
      { filename: 'bad\u0000name.csv' },
      { filename: '' },
      { bytes: 0 },
      { bytes: MAX_ARCHIVE_BYTES + 1 },
      { bytes: 1.5 },
      { mimeType: 'text/csv\r\nother: value' },
      { environment: 'preview' },
      { secret: 'not-accepted' },
    ]) {
      expect(parseArchiveUploadMetadata({ ...metadata, ...change })).toBeNull();
    }
  });
});
