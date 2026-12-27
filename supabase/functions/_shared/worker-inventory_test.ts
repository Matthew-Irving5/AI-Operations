import { workerInventorySchema } from "./worker-inventory.ts";

const item = {
  pathToken: "a".repeat(64),
  filename: "example.txt",
  sizeBytes: 12,
  sha256: null,
};

Deno.test("inventory accepts old workers and timestamped metadata", () => {
  for (
    const entry of [item, { ...item, modifiedAt: "2026-12-01T12:00:00+00:00" }]
  ) {
    if (!workerInventorySchema.safeParse([entry]).success) {
      throw new Error("valid_metadata_rejected");
    }
  }
});

Deno.test("inventory rejects file contents and invalid timestamps or hashes", () => {
  for (
    const entry of [
      { ...item, content: "synthetic file contents" },
      { ...item, modifiedAt: "2026-12-01T12:00:00" },
      { ...item, sha256: "invalid" },
      { ...item, filename: "../example.txt" },
      { ...item, filename: "C:private.txt" },
      { ...item, filename: "private\u0000.txt" },
      { ...item, filename: ".." },
    ]
  ) {
    if (workerInventorySchema.safeParse([entry]).success) {
      throw new Error("invalid_metadata_accepted");
    }
  }
});
