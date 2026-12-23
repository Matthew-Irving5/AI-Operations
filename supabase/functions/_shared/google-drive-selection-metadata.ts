export type SelectedDriveMetadata = Readonly<{
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string | null;
}>;

export function isDriveSelectionId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,320}$/.test(value);
}

/** Accept metadata only for the exact requested, non-trashed Drive file. */
export function parseSelectedDriveMetadata(
  value: unknown,
  expectedId: string,
): SelectedDriveMetadata | null {
  if (
    !isDriveSelectionId(expectedId) || !value || typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return null;
  }
  const file = value as Record<string, unknown>;
  if (
    file.id !== expectedId || typeof file.name !== "string" ||
    !file.name.trim() ||
    typeof file.mimeType !== "string" ||
    !/^[\w.+-]+\/[\w.+-]+$/.test(file.mimeType) ||
    (file.trashed !== undefined && file.trashed !== false) ||
    (file.modifiedTime !== undefined &&
      (typeof file.modifiedTime !== "string" ||
        !Number.isFinite(Date.parse(file.modifiedTime))))
  ) return null;
  return {
    id: expectedId,
    name: file.name,
    mimeType: file.mimeType,
    modifiedTime: file.modifiedTime as string | undefined ?? null,
  };
}
