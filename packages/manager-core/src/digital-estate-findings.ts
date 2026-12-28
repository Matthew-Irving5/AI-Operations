import { createHash } from 'node:crypto';

/** Inventory metadata from one validated, owner-scoped scan. */
export type InventoryFingerprint = {
  pathToken: string;
  sizeBytes: number;
  sha256?: string | null;
};

export type DuplicateInventoryFinding = {
  scanId: string;
  sha256: string;
  sizeBytes: number;
  pathTokens: string[];
  estimatedReclaimableBytes: number;
  classification: 'duplicate_observation';
};

/** Estimates assume one copy is retained. No file access or deletion is performed. */
export function duplicateInventoryFindings(
  scanId: string,
  items: readonly InventoryFingerprint[],
): DuplicateInventoryFinding[] {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(scanId)) {
    throw new Error('invalid_inventory_scan_id');
  }
  const paths = new Set<string>();
  const groups = new Map<string, { sizeBytes: number; paths: string[] }>();
  for (const item of items) {
    if (!/^[a-f0-9]{64}$/.test(item.pathToken) || paths.has(item.pathToken)) {
      throw new Error('invalid_or_duplicate_inventory_path');
    }
    paths.add(item.pathToken);
    if (!Number.isSafeInteger(item.sizeBytes) || item.sizeBytes < 0) {
      throw new Error('invalid_inventory_size');
    }
    if (item.sha256 == null) continue;
    if (!/^[a-f0-9]{64}$/.test(item.sha256)) throw new Error('invalid_inventory_hash');
    const group = groups.get(item.sha256);
    if (group && group.sizeBytes !== item.sizeBytes)
      throw new Error('inventory_hash_size_conflict');
    if (group) group.paths.push(item.pathToken);
    else groups.set(item.sha256, { sizeBytes: item.sizeBytes, paths: [item.pathToken] });
  }
  return [...groups.entries()]
    .filter(([, group]) => group.paths.length > 1)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([sha256, group]) => {
      const estimatedReclaimableBytes = group.sizeBytes * (group.paths.length - 1);
      if (!Number.isSafeInteger(estimatedReclaimableBytes))
        throw new Error('inventory_size_overflow');
      return {
        scanId,
        sha256,
        sizeBytes: group.sizeBytes,
        pathTokens: group.paths.sort(),
        estimatedReclaimableBytes,
        classification: 'duplicate_observation',
      };
    });
}

/** Identify the same duplicate group across scans without including scan identity. */
export function fingerprintDuplicateInventoryFinding(
  scope: Readonly<{ userId: string; deviceId: string }>,
  finding: DuplicateInventoryFinding,
): string {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (
    !uuid.test(scope.userId) ||
    !uuid.test(scope.deviceId) ||
    finding.classification !== 'duplicate_observation' ||
    !/^[a-f0-9]{64}$/.test(finding.sha256)
  )
    throw new Error('invalid_duplicate_finding_scope');
  const derived = duplicateInventoryFindings(
    finding.scanId,
    finding.pathTokens.map((pathToken) => ({
      pathToken,
      sizeBytes: finding.sizeBytes,
      sha256: finding.sha256,
    })),
  )[0];
  if (!derived || derived.estimatedReclaimableBytes !== finding.estimatedReclaimableBytes)
    throw new Error('invalid_duplicate_finding');
  return createHash('sha256')
    .update(
      JSON.stringify([
        'duplicate_inventory:v1',
        scope.userId.toLowerCase(),
        scope.deviceId.toLowerCase(),
        derived.sha256,
        derived.sizeBytes,
        derived.pathTokens,
      ]),
    )
    .digest('hex');
}
