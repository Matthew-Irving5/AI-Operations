import { describe, expect, it } from 'vitest';
import { inventoryStorageSummary } from './digital-estate-storage';

const scanId = '10000000-0000-4000-8000-000000000001';
const token = (value: string) => value.repeat(64);

describe('inventory storage summary', () => {
  it('totals observed bytes and returns bounded, deterministic evidence', () => {
    const items = [
      { pathToken: token('c'), sizeBytes: 20 },
      { pathToken: token('b'), sizeBytes: 20 },
      { pathToken: token('a'), sizeBytes: 5 },
    ];
    expect(inventoryStorageSummary(scanId, items, 1)).toEqual({
      scanId,
      observedFileCount: 3,
      observedBytes: 45,
      largest: [{ pathToken: token('b'), sizeBytes: 20 }],
    });
    expect(items[0]?.pathToken).toBe(token('c'));
  });

  it('rejects duplicate evidence and unsafe byte totals', () => {
    const item = { pathToken: token('a'), sizeBytes: 1 };
    expect(() => inventoryStorageSummary(scanId, [item, item])).toThrow(
      'invalid_or_duplicate_inventory_path',
    );
    expect(() =>
      inventoryStorageSummary(scanId, [
        { ...item, sizeBytes: Number.MAX_SAFE_INTEGER },
        { pathToken: token('b'), sizeBytes: 1 },
      ]),
    ).toThrow('inventory_size_overflow');
    expect(() => inventoryStorageSummary(scanId, [], 101)).toThrow('invalid_storage_limit');
  });
});
