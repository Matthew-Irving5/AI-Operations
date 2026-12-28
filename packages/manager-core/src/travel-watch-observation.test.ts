import { expect, it } from 'vitest';
import { validateTravelWatchObservation } from './travel-watch-observation';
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
