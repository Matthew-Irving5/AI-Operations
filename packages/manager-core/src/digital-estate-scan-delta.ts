type ScanItem = Readonly<{
  pathToken: string;
  sizeBytes: number;
  sha256?: string | null;
  modifiedAt?: string | null;
}>;

type InventorySnapshot = Readonly<{
  scanId: string;
  userId: string;
  deviceId: string;
  capturedAt: string;
  complete: boolean;
  items: readonly ScanItem[];
}>;

function indexItems(items: readonly ScanItem[]): Map<string, ScanItem> {
  const indexed = new Map<string, ScanItem>();
  for (const item of items) {
    if (!/^[a-f0-9]{64}$/.test(item.pathToken) || indexed.has(item.pathToken)) {
      throw new Error('invalid_or_duplicate_inventory_path');
    }
    if (!Number.isSafeInteger(item.sizeBytes) || item.sizeBytes < 0)
      throw new Error('invalid_inventory_size');
    if (item.sha256 != null && !/^[a-f0-9]{64}$/.test(item.sha256))
      throw new Error('invalid_inventory_hash');
    indexed.set(item.pathToken, item);
  }
  return indexed;
}

/** Compare two complete scans of the same owner and device using opaque evidence. */
export function inventoryScanDelta(previous: InventorySnapshot, current: InventorySnapshot) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (
    ![
      previous.scanId,
      current.scanId,
      previous.userId,
      current.userId,
      previous.deviceId,
      current.deviceId,
    ].every((id) => uuid.test(id))
  ) {
    throw new Error('invalid_inventory_scope');
  }
  if (previous.userId !== current.userId || previous.deviceId !== current.deviceId) {
    throw new Error('inventory_scope_mismatch');
  }
  if (!previous.complete || !current.complete) throw new Error('incomplete_inventory_scan');
  const before = Date.parse(previous.capturedAt);
  const after = Date.parse(current.capturedAt);
  if (
    !Number.isFinite(before) ||
    !Number.isFinite(after) ||
    after <= before ||
    previous.scanId === current.scanId
  ) {
    throw new Error('invalid_inventory_scan_order');
  }
  const oldItems = indexItems(previous.items);
  const newItems = indexItems(current.items);
  const added = [...newItems.keys()].filter((path) => !oldItems.has(path)).sort();
  const removed = [...oldItems.keys()].filter((path) => !newItems.has(path)).sort();
  const changed = [...newItems.keys()]
    .filter((path) => {
      const oldItem = oldItems.get(path);
      const newItem = newItems.get(path)!;
      return (
        oldItem !== undefined &&
        (oldItem.sizeBytes !== newItem.sizeBytes ||
          (oldItem.sha256 ?? null) !== (newItem.sha256 ?? null) ||
          (oldItem.modifiedAt ?? null) !== (newItem.modifiedAt ?? null))
      );
    })
    .sort();
  return {
    previousScanId: previous.scanId,
    currentScanId: current.scanId,
    added,
    removed,
    changed,
  };
}
