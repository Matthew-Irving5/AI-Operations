import { describe, expect, it } from 'vitest';
import { duplicateInventoryFindings } from './digital-estate-findings';

const scanId = '10000000-0000-4000-8000-000000000001';
const token = (value: string) => value.repeat(64);

describe('duplicate inventory observations', () => {
  it('groups exact hashes, estimates all but one copy, and references only scan paths', () => {
    const findings = duplicateInventoryFindings(scanId, [
      { pathToken: token('c'), sizeBytes: 12, sha256: token('a') },
      { pathToken: token('b'), sizeBytes: 12, sha256: token('a') },
      { pathToken: token('d'), sizeBytes: 12, sha256: token('a') },
      { pathToken: token('e'), sizeBytes: 12, sha256: null },
      { pathToken: token('f'), sizeBytes: 12, sha256: token('f') },
    ]);
    expect(findings).toEqual([
      {
        scanId,
        sha256: token('a'),
        sizeBytes: 12,
        pathTokens: [token('b'), token('c'), token('d')],
        estimatedReclaimableBytes: 24,
        classification: 'duplicate_observation',
      },
    ]);
  });

  it('rejects repeated paths and inconsistent sizes instead of inflating estimates', () => {
    const item = { pathToken: token('b'), sizeBytes: 12, sha256: token('a') };
    expect(() => duplicateInventoryFindings(scanId, [item, item])).toThrow(
      'invalid_or_duplicate_inventory_path',
    );
    expect(() =>
      duplicateInventoryFindings(scanId, [item, { ...item, pathToken: token('c'), sizeBytes: 13 }]),
    ).toThrow('inventory_hash_size_conflict');
  });
});
