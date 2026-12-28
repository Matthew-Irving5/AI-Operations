import { describe, expect, it } from 'vitest';
import {
  duplicateInventoryFindings,
  fingerprintDuplicateInventoryFinding,
} from './digital-estate-findings';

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

it('keeps the same duplicate fingerprint across scans and order, scoped to owner and device', () => {
  const scope = {
    userId: '10000000-0000-4000-8000-000000000002',
    deviceId: '10000000-0000-4000-8000-000000000003',
  };
  const token = (value: string) => value.repeat(64);
  const items = [
    { pathToken: token('b'), sizeBytes: 12, sha256: token('a') },
    { pathToken: token('c'), sizeBytes: 12, sha256: token('a') },
  ];
  const first = duplicateInventoryFindings(scanId, items)[0]!;
  const second = duplicateInventoryFindings(
    '10000000-0000-4000-8000-000000000004',
    [...items].reverse(),
  )[0]!;
  const key = fingerprintDuplicateInventoryFinding(scope, first);
  expect(fingerprintDuplicateInventoryFinding(scope, second)).toBe(key);
  expect(
    fingerprintDuplicateInventoryFinding({ ...scope, deviceId: scope.userId }, second),
  ).not.toBe(key);
  const changed = duplicateInventoryFindings(scanId, [
    ...items,
    { pathToken: token('d'), sizeBytes: 12, sha256: token('a') },
  ])[0]!;
  expect(fingerprintDuplicateInventoryFinding(scope, changed)).not.toBe(key);
});
