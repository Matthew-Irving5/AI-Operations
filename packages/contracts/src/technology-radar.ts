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
