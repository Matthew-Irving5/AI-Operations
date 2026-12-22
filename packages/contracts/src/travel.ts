import { z } from 'zod';
import { evidenceReferenceSchema } from './evidence.ts';

export const travelQuoteStatusSchema = z.enum([
  'verified_live',
  'indicative',
  'historical',
  'unknown',
]);
const minorUnits = z.int().nonnegative();

export const travelQuoteSchema = z
  .strictObject({
    status: travelQuoteStatusSchema,
    currency: z.string().regex(/^[A-Z]{3}$/),
    priceMinor: minorUnits.nullable(),
    baggageMinor: minorUnits.nullable(),
    mandatoryFeesMinor: minorUnits.nullable(),
    // Keep the source URL and retrieval timestamp on one canonical reference.
    evidence: evidenceReferenceSchema.nullable(),
  })
  .refine(({ status, priceMinor }) => status !== 'verified_live' || priceMinor !== null, {
    path: ['priceMinor'],
    message: 'A verified live quote requires a price',
  })
  .refine(
    ({ status, evidence }) =>
      status !== 'verified_live' ||
      (evidence !== null &&
        evidence.sourceUrl !== null &&
        /^https?:\/\//i.test(evidence.sourceUrl) &&
        evidence.retrievedAt !== null &&
        ['provider_verified', 'authoritative_url'].includes(evidence.verificationMethod) &&
        ['medium', 'high'].includes(evidence.confidence) &&
        (evidence.expiresAt === null ||
          Date.parse(evidence.expiresAt) > Date.parse(evidence.retrievedAt))),
    {
      path: ['evidence'],
      message: 'A verified live quote requires verified price evidence valid at retrieval',
    },
  );

export type TravelQuote = z.infer<typeof travelQuoteSchema>;
