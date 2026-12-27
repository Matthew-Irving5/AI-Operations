import { describe, expect, it } from 'vitest';
import { inventoryScanDelta } from './digital-estate-scan-delta';

const token = (value: string) => value.repeat(64);
const id = (value: string) => `10000000-0000-4000-8000-00000000000${value}`;
const previous = {
  scanId: id('1'),
  userId: id('3'),
  deviceId: id('4'),
  capturedAt: '2026-01-01T00:00:00Z',
  complete: true,
  items: [
    { pathToken: token('a'), sizeBytes: 10 },
    { pathToken: token('b'), sizeBytes: 20 },
  ],
};
const current = {
  ...previous,
  scanId: id('2'),
  capturedAt: '2026-01-02T00:00:00Z',
  items: [
    { pathToken: token('a'), sizeBytes: 11 },
    { pathToken: token('c'), sizeBytes: 30 },
  ],
};

describe('inventory scan delta', () => {
  it('returns deterministic added, removed and changed evidence', () => {
    expect(inventoryScanDelta(previous, current)).toEqual({
      previousScanId: id('1'),
      currentScanId: id('2'),
      added: [token('c')],
      removed: [token('b')],
      changed: [token('a')],
    });
  });

  it('rejects incomplete, misordered and cross-device scans', () => {
    expect(() => inventoryScanDelta(previous, { ...current, complete: false })).toThrow(
      'incomplete_inventory_scan',
    );
    expect(() => inventoryScanDelta(current, previous)).toThrow('invalid_inventory_scan_order');
    expect(() => inventoryScanDelta(previous, { ...current, deviceId: id('5') })).toThrow(
      'inventory_scope_mismatch',
    );
    expect(() => inventoryScanDelta(previous, { ...current, userId: id('5') })).toThrow(
      'inventory_scope_mismatch',
    );
  });
});
