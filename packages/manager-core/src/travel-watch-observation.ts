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

export type TravelTimeBaseline = Readonly<{
  subject: TravelWatchSubject;
  value: string;
}>;
/** User-selected positive whole minutes, inclusive of the boundary. Direction is relative to the planned time. */
export type TravelTimeThreshold = Readonly<{
  minutes: number;
  direction: 'earlier' | 'later' | 'either';
}>;

/** Compare against the original planned time without advancing the baseline or sending a notification. */
export function compareTravelWatchTime(
  subject: TravelWatchSubject,
  baseline: TravelTimeBaseline,
  observation: TravelWatchObservation,
  threshold: TravelTimeThreshold,
  asOf: string,
  maxAgeMs: number,
) {
  const degraded = (reason: string) => ({ status: 'degraded' as const, reason });
  if (
    baseline.subject.userId !== subject.userId ||
    baseline.subject.objectId !== subject.objectId ||
    baseline.subject.fact !== subject.fact
  )
    return degraded('baseline_subject_mismatch');
  const thresholdMs = threshold.minutes * 60_000;
  if (
    !Number.isSafeInteger(threshold.minutes) ||
    threshold.minutes <= 0 ||
    !Number.isSafeInteger(thresholdMs) ||
    !['earlier', 'later', 'either'].includes(threshold.direction)
  )
    return degraded('threshold_invalid');
  const verified = validateTravelWatchObservation(subject, observation, asOf, maxAgeMs);
  if (verified.status === 'degraded') return verified;
  const instant = (value: string) =>
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
      ? Date.parse(value)
      : NaN;
  const deltaMs = instant(verified.value) - instant(baseline.value);
  if (!Number.isFinite(deltaMs)) return degraded('time_value_invalid');
  const matchesDirection =
    threshold.direction === 'either' ||
    (threshold.direction === 'earlier' ? deltaMs < 0 : deltaMs > 0);
  return {
    status:
      matchesDirection && Math.abs(deltaMs) >= thresholdMs
        ? ('material_change' as const)
        : ('no_material_change' as const),
    deltaMs,
    evidenceId: verified.evidenceId,
  };
}
