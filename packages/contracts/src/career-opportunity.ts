import { z } from 'zod';
import { evidenceReferenceSchema } from './evidence.ts';

const text = z.string().trim().min(1).max(500);
const timestamp = z.string().datetime({ offset: true });
const httpsUrl = z
  .string()
  .url()
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password;
    } catch {
      return false;
    }
  });

function verifiedEvidence(evidence: z.infer<typeof evidenceReferenceSchema>) {
  return (
    evidence.sourceType !== 'legacy_reference' &&
    evidence.retrievedAt !== null &&
    ['authoritative_url', 'provider_verified', 'source_document'].includes(
      evidence.verificationMethod,
    ) &&
    ['medium', 'high'].includes(evidence.confidence)
  );
}

export const careerOpportunitySchema = z.strictObject({
  company: text,
  role: text,
  workMode: z.enum(['remote', 'hybrid', 'onsite', 'unknown']),
  location: text.nullable(),
  experience: text.nullable(),
  salary: z
    .strictObject({
      minMinor: z.number().int().nonnegative(),
      maxMinor: z.number().int().nonnegative(),
      currency: z.string().regex(/^[A-Z]{3}$/),
      evidence: evidenceReferenceSchema,
    })
    .refine((salary) => salary.minMinor <= salary.maxMinor && verifiedEvidence(salary.evidence))
    .nullable(),
  postedAt: timestamp.nullable(),
  applicationUrl: httpsUrl,
  deadlineAt: timestamp.nullable(),
  evidence: z.array(evidenceReferenceSchema),
  uncertainty: z.array(text),
});
export type CareerOpportunity = z.infer<typeof careerOpportunitySchema>;

const freshnessPolicySchema = z.strictObject({
  asOf: timestamp,
  maxAgeDays: z.number().int().positive(),
});

export function assessCareerOpportunityFreshness(
  input: CareerOpportunity,
  policy: {
    asOf: string;
    maxAgeDays: number;
  },
) {
  const job = careerOpportunitySchema.parse(input);
  const { asOf, maxAgeDays } = freshnessPolicySchema.parse(policy);
  const now = Date.parse(asOf);
  if (job.deadlineAt && Date.parse(job.deadlineAt) <= now) {
    return { kind: 'stale', reason: 'deadline_passed' } as const;
  }
  if (!job.postedAt || Date.parse(job.postedAt) > now) {
    return { kind: 'unverified', reason: 'posting_date_unverified' } as const;
  }
  const postedAt = Date.parse(job.postedAt);
  const verified = job.evidence.some(
    (evidence) =>
      verifiedEvidence(evidence) &&
      evidence.retrievedAt !== null &&
      Date.parse(evidence.retrievedAt) <= now &&
      Date.parse(evidence.retrievedAt) >= postedAt,
  );
  if (!verified) return { kind: 'unverified', reason: 'source_unverified' } as const;
  if (now - postedAt > maxAgeDays * 86_400_000) {
    return { kind: 'stale', reason: 'posting_expired' } as const;
  }
  return { kind: 'fresh' } as const;
}
