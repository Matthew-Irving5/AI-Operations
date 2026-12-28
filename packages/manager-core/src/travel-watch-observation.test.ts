import { expect, it } from 'vitest';
import { compareTravelWatchTime, validateTravelWatchObservation } from './travel-watch-observation';
const timestamp = '2026-12-01T12:00:00Z';
const userId = '11b56536-e2d1-42f0-bd8c-62bf4a90ae5e';
const validEvidence = {
  contractVersion: 1,
  id: '6056f246-3a7d-4d81-9a7d-c7005c914967',
  userId,
  sourceType: 'external_url',
  sourceObjectId: null,
  researchSourceId: null,
  sourceRecordTable: null,
  sourceRecordId: null,
  sourceUrl: 'https://example.test/authoritative-source',
  sourceKey: null,
  title: 'Authoritative source',
  sha256: null,
  capturedAt: null,
  retrievedAt: timestamp,
  verificationMethod: 'authoritative_url',
  confidence: 'high',
  expiresAt: null,
  workflowRunId: null,
  aiCallId: null,
  traceEventId: null,
  promptVersionId: null,
  modelId: null,
  provenance: {},
  createdAt: timestamp,
} as const;

const subject = { userId, objectId: '11c0d04b-9514-4ad8-983f-aaf4c21f32f2', fact: 'arrival' };
const observation = {
  status: 'observed' as const,
  objectId: subject.objectId,
  fact: subject.fact,
  value: '2026-12-01T13:00:00Z',
  evidence: validEvidence,
};
const now = '2026-12-01T12:05:00Z';

it('accepts only current verified evidence for the same watch fact', () => {
  expect(validateTravelWatchObservation(subject, observation, now, 300_000)).toEqual({
    status: 'verified',
    value: observation.value,
    evidenceId: validEvidence.id,
    retrievedAt: timestamp,
  });
  expect(
    validateTravelWatchObservation(subject, { ...observation, fact: 'departure' }, now, 300_000),
  ).toEqual({ status: 'degraded', reason: 'subject_mismatch' });
  expect(
    validateTravelWatchObservation(
      subject,
      { ...observation, evidence: { ...validEvidence, userId: subject.objectId } },
      now,
      300_000,
    ),
  ).toEqual({ status: 'degraded', reason: 'evidence_unverified' });
});

it('degrades outages, unverified and stale observations without emitting a value', () => {
  expect(validateTravelWatchObservation(subject, { status: 'unavailable' }, now, 300_000)).toEqual({
    status: 'degraded',
    reason: 'provider_unavailable',
  });
  expect(
    validateTravelWatchObservation(
      subject,
      { ...observation, evidence: { ...validEvidence, verificationMethod: 'model_inference' } },
      now,
      300_000,
    ),
  ).toEqual({ status: 'degraded', reason: 'evidence_unverified' });
  expect(validateTravelWatchObservation(subject, observation, now, 299_999)).toEqual({
    status: 'degraded',
    reason: 'evidence_not_current',
  });
  expect(
    validateTravelWatchObservation(subject, observation, '2026-12-01T11:59:59Z', 300_000),
  ).toEqual({ status: 'degraded', reason: 'evidence_not_current' });
});

it('compares verified time changes against the explicit baseline and inclusive threshold', () => {
  const baseline = { subject, value: '2026-12-01T12:00:00Z' };
  const threshold = { minutes: 60, direction: 'later' as const };
  expect(compareTravelWatchTime(subject, baseline, observation, threshold, now, 300_000)).toEqual({
    status: 'material_change',
    deltaMs: 3_600_000,
    evidenceId: validEvidence.id,
  });
  expect(
    compareTravelWatchTime(
      subject,
      baseline,
      observation,
      { ...threshold, minutes: 61 },
      now,
      300_000,
    ),
  ).toMatchObject({ status: 'no_material_change', deltaMs: 3_600_000 });
  expect(
    compareTravelWatchTime(
      subject,
      baseline,
      observation,
      { ...threshold, direction: 'earlier' },
      now,
      300_000,
    ),
  ).toMatchObject({ status: 'no_material_change' });
  expect(baseline.value).toBe('2026-12-01T12:00:00Z');
});

it('does not produce a change from unavailable evidence or invalid comparison inputs', () => {
  const baseline = { subject, value: '2026-12-01T12:00:00Z' };
  const threshold = { minutes: 10, direction: 'either' as const };
  expect(
    compareTravelWatchTime(subject, baseline, { status: 'unavailable' }, threshold, now, 300_000),
  ).toEqual({ status: 'degraded', reason: 'provider_unavailable' });
  expect(
    compareTravelWatchTime(
      subject,
      { ...baseline, value: 'invalid' },
      observation,
      threshold,
      now,
      300_000,
    ),
  ).toEqual({ status: 'degraded', reason: 'time_value_invalid' });
  expect(
    compareTravelWatchTime(
      subject,
      baseline,
      observation,
      { ...threshold, minutes: 0 },
      now,
      300_000,
    ),
  ).toEqual({ status: 'degraded', reason: 'threshold_invalid' });
});
