import { z } from "npm:zod@4.6.6";

// Older workers omit modifiedAt. Never accept file contents in inventory results.
export const workerInventorySchema = z.array(z.strictObject({
  pathToken: z.string().regex(/^[a-f0-9]{64}$/),
  filename: z.string().min(1).max(255).regex(/^[^/\\:]+$/).refine((name) =>
    name !== "." && name !== ".." && [...name].every((character) => {
      const code = character.codePointAt(0)!;
      return code >= 32 && code !== 127;
    })
  ),
  sizeBytes: z.int().nonnegative(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).nullable().optional(),
  modifiedAt: z.iso.datetime({ offset: true }).nullable().optional(),
})).max(10_000);
