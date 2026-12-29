import { z } from 'zod';
import { evidenceReferenceSchema } from './evidence.ts';

const text = z.string().trim().min(1);
const timestamp = z.string().datetime({ offset: true });

export const technologyRadarObservationSchema = z
  .strictObject({
    claim: text,
    category: text,
    maturity: text,
    overlap: text,
    publishedAt: timestamp,
    retrievedAt: timestamp,
    evidence: evidenceReferenceSchema.nullable(),
    rationale: text,
    status: z.enum(['uncertain', 'verified']),
  })
  .refine(({ publishedAt, retrievedAt }) => Date.parse(publishedAt) <= Date.parse(retrievedAt), {
    path: ['retrievedAt'],
    message: 'Retrieval cannot precede publication',
  })
  .refine(
    ({ evidence, status, retrievedAt }) =>
      status === 'uncertain' ||
      (evidence !== null &&
        evidence.sourceType !== 'legacy_reference' &&
        evidence.retrievedAt !== null &&
        Date.parse(evidence.retrievedAt) === Date.parse(retrievedAt) &&
        ['authoritative_url', 'provider_verified', 'source_document'].includes(
          evidence.verificationMethod,
        ) &&
        ['medium', 'high'].includes(evidence.confidence)),
    {
      path: ['evidence'],
      message: 'Verified claims require supporting source evidence from this retrieval',
    },
  );

export type TechnologyRadarObservation = z.infer<typeof technologyRadarObservationSchema>;

export const technologyRadarRecordInputSchema = z
  .strictObject({
    userId: z.string().uuid(),
    technologyKey: z.string().trim().min(1).max(160),
    requestId: z.string().uuid(),
    observation: technologyRadarObservationSchema,
  })
  .refine(
    ({ userId, observation }) => !observation.evidence || observation.evidence.userId === userId,
    {
      path: ['observation', 'evidence'],
      message: 'Radar evidence must belong to the observation owner',
    },
  );
export const technologyRadarRecordResultSchema = z.strictObject({
  id: z.string().uuid(),
  kind: z.enum(['new', 'changed', 'unchanged']),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  replay: z.boolean(),
});
export type TechnologyRadarRecordInput = z.infer<typeof technologyRadarRecordInputSchema>;

const materialFields = ['claim', 'category', 'maturity', 'overlap', 'status'] as const;
type MaterialField = (typeof materialFields)[number];

function materialValues(observation: TechnologyRadarObservation) {
  return materialFields.map((field) => observation[field].replace(/\s+/g, ' ').trim());
}

// Retrieval metadata and explanatory rationale do not change the assessed capability.
export async function technologyRadarFingerprint(
  input: TechnologyRadarObservation,
): Promise<string> {
  const observation = technologyRadarObservationSchema.parse(input);
  const bytes = new TextEncoder().encode(JSON.stringify(materialValues(observation)));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Compare observations for the same technology and user, as selected by the caller.
export async function compareTechnologyRadarObservations(
  previous: TechnologyRadarObservation | null,
  current: TechnologyRadarObservation,
) {
  const next = technologyRadarObservationSchema.parse(current);
  const fingerprint = await technologyRadarFingerprint(next);
  if (previous === null) {
    return { kind: 'new', fingerprint, changedFields: [] as MaterialField[] } as const;
  }
  const prior = technologyRadarObservationSchema.parse(previous);
  const before = materialValues(prior);
  const after = materialValues(next);
  const changedFields = materialFields.filter((_, index) => before[index] !== after[index]);
  return {
    kind: changedFields.length ? 'changed' : 'unchanged',
    fingerprint,
    changedFields,
  } as const;
}
