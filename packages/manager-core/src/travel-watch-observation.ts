import { evidenceReferenceSchema } from '@ai-operations/contracts';

export type TravelWatchSubject = Readonly<{ userId: string; objectId: string; fact: string }>;
export type TravelWatchObservation =
  | Readonly<{ status: 'unavailable' }>
  | Readonly<{
      status: 'observed';
      objectId: string;
      fact: string;
      value: string;
      evidence: unknown;
    }>;

/** A missing or unverified observation must never become a disruption signal. */
export function validateTravelWatchObservation(
  subject: TravelWatchSubject,
  observation: TravelWatchObservation,
  asOf: string,
  maxAgeMs: number,
) {
  const degraded = (reason: string) => ({ status: 'degraded' as const, reason });
  if (observation.status === 'unavailable') return degraded('provider_unavailable');
  if (observation.objectId !== subject.objectId || observation.fact !== subject.fact)
    return degraded('subject_mismatch');
  const evidence = evidenceReferenceSchema.safeParse(observation.evidence);
  if (
    !evidence.success ||
    evidence.data.userId !== subject.userId ||
    !evidence.data.retrievedAt ||
    !['provider_verified', 'authoritative_url'].includes(evidence.data.verificationMethod) ||
    !['medium', 'high'].includes(evidence.data.confidence)
  )
    return degraded('evidence_unverified');
  const now = Date.parse(asOf);
  const observed = Date.parse(evidence.data.retrievedAt);
  const expiry = evidence.data.expiresAt === null ? Infinity : Date.parse(evidence.data.expiresAt);
  if (
    !Number.isFinite(now) ||
    !/(?:Z|[+-]\d{2}:\d{2})$/.test(asOf) ||
    !Number.isSafeInteger(maxAgeMs) ||
    maxAgeMs < 0 ||
    observed > now ||
    now - observed > maxAgeMs ||
    now >= expiry
  )
    return degraded('evidence_not_current');
  return {
    status: 'verified' as const,
    value: observation.value,
    evidenceId: evidence.data.id,
    retrievedAt: evidence.data.retrievedAt,
  };
}
