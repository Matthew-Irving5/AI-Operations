type StorageItem = Readonly<{ pathToken: string; sizeBytes: number }>;

/** Summarise only the files observed in one scan, using opaque evidence tokens. */
export function inventoryStorageSummary(scanId: string, items: readonly StorageItem[], limit = 10) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(scanId)) {
    throw new Error('invalid_inventory_scan_id');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new Error('invalid_storage_limit');
  const seen = new Set<string>();
  let observedBytes = 0;
  for (const item of items) {
    if (!/^[a-f0-9]{64}$/.test(item.pathToken) || seen.has(item.pathToken)) {
      throw new Error('invalid_or_duplicate_inventory_path');
    }
    seen.add(item.pathToken);
    if (!Number.isSafeInteger(item.sizeBytes) || item.sizeBytes < 0)
      throw new Error('invalid_inventory_size');
    observedBytes += item.sizeBytes;
    if (!Number.isSafeInteger(observedBytes)) throw new Error('inventory_size_overflow');
  }
  const largest = [...items]
    .sort(
      (a, b) =>
        b.sizeBytes - a.sizeBytes ||
        (a.pathToken < b.pathToken ? -1 : a.pathToken > b.pathToken ? 1 : 0),
    )
    .slice(0, limit)
    .map(({ pathToken, sizeBytes }) => ({ pathToken, sizeBytes }));
  return { scanId, observedFileCount: items.length, observedBytes, largest };
}
