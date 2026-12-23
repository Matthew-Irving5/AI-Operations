import {
  isDriveSelectionId,
  parseSelectedDriveMetadata,
} from "./google-drive-selection-metadata.ts";

const file = {
  id: "file_A",
  name: "Synthetic file",
  mimeType: "text/plain",
  modifiedTime: "2026-10-21T12:00:00Z",
};

Deno.test("selected Drive metadata accepts only the requested file", () => {
  const parsed = parseSelectedDriveMetadata(file, "file_A");
  if (JSON.stringify(parsed) !== JSON.stringify(file)) {
    throw new Error("valid_metadata_rejected");
  }
  if (
    parseSelectedDriveMetadata({
      id: file.id,
      name: file.name,
      mimeType: file.mimeType,
    }, file.id)
      ?.modifiedTime !== null
  ) throw new Error("optional_modified_time_invalid");
  if (parseSelectedDriveMetadata(file, "file_B") !== null) {
    throw new Error("foreign_file_accepted");
  }
});

Deno.test("selected Drive metadata rejects invalid or trashed provider responses", () => {
  for (
    const value of [
      null,
      [],
      { ...file, name: "  " },
      { ...file, mimeType: "invalid" },
      { ...file, trashed: true },
      { ...file, trashed: "false" },
      { ...file, modifiedTime: "invalid" },
      { ...file, modifiedTime: null },
    ]
  ) {
    if (parseSelectedDriveMetadata(value, file.id) !== null) {
      throw new Error("invalid_metadata_accepted");
    }
  }
});

Deno.test("selected Drive IDs cannot alter the provider path", () => {
  if (!isDriveSelectionId("file_A-1")) {
    throw new Error("valid_file_id_rejected");
  }
  for (const id of ["", "../file", "file?fields=all", "x".repeat(321), null]) {
    if (isDriveSelectionId(id)) throw new Error("unsafe_file_id_accepted");
  }
});
