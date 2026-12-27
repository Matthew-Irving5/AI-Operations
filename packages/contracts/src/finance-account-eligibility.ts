import { z } from 'zod';

const fact = z.strictObject({
  result: z.enum(['pass', 'fail', 'unknown']),
  verification: z.enum(['user_verified', 'provider_verified', 'unverified']),
  evidenceIds: z.array(z.uuid()),
});

const inputSchema = z.strictObject({
  affectsMainAccount: z.boolean(),
  requiresCreditCheck: z.boolean(),
  mainAccountPreserved: fact.nullable(),
  creditEligibility: fact.nullable(),
});

/** Require verified evidence for each applicable account constraint. */
export function evaluateAccountConstraints(input: unknown) {
  const parsed = inputSchema.parse(input);
  const required = [
    ...(parsed.affectsMainAccount ? [parsed.mainAccountPreserved] : []),
    ...(parsed.requiresCreditCheck ? [parsed.creditEligibility] : []),
  ];
  const verified = (entry: z.infer<typeof fact> | null) =>
    entry !== null && entry.verification !== 'unverified' && entry.evidenceIds.length > 0;
  const failed = required.some((entry) => verified(entry) && entry?.result === 'fail');
  const unknown = required.some((entry) => !verified(entry) || entry?.result === 'unknown');
  return Object.freeze({
    state: failed ? 'excluded' as const : unknown ? 'unknown' as const : 'satisfied' as const,
    evidenceIds: Object.freeze([...new Set(required.flatMap((entry) =>
      verified(entry) && entry ? entry.evidenceIds : []))].sort()),
  });
}
