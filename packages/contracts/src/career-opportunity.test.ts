import { describe, expect, it } from 'vitest';
import {
  assessCareerOpportunityFreshness as assess,
  careerOpportunitySchema as schema,
} from './career-opportunity.ts';

const evidence = {
  contractVersion: 1,
  id: '6056f246-3a7d-4d81-9a7d-c7005c914967',
  userId: '11b56536-e2d1-42f0-bd8c-62bf4a90ae5e',
  sourceType: 'external_url',
  sourceObjectId: null,
  researchSourceId: null,
  sourceRecordTable: null,
  sourceRecordId: null,
  sourceUrl: 'https://example.test/jobs/123',
  sourceKey: null,
  title: 'Synthetic job',
  sha256: null,
  capturedAt: null,
  retrievedAt: '2026-12-02T12:00:00Z',
  verificationMethod: 'authoritative_url',
  confidence: 'high',
  expiresAt: null,
  workflowRunId: null,
  aiCallId: null,
  traceEventId: null,
  promptVersionId: null,
  modelId: null,
  provenance: {},
  createdAt: '2026-12-02T12:00:00Z',
};
const job = {
  company: 'Synthetic company',
  role: 'Engineer',
  workMode: 'remote',
  location: null,
  experience: 'Three years',
  salary: null,
  postedAt: '2026-12-01T12:00:00Z',
  applicationUrl: 'https://example.test/jobs/123/apply',
  deadlineAt: null,
  evidence: [evidence],
  uncertainty: [],
};
const policy = { asOf: '2026-12-03T12:00:00Z', maxAgeDays: 30 };

describe('career opportunity evidence and freshness', () => {
  it('preserves unknown compensation and validates sourced minor-unit salary', () => {
    expect(schema.parse(job).salary).toBeNull();
    const salary = { minMinor: 5000000, maxMinor: 7000000, currency: 'GBP', evidence };
    expect(schema.parse({ ...job, salary }).salary).toEqual(salary);
    expect(schema.safeParse({ ...job, salary: { ...salary, minMinor: 8000000 } }).success).toBe(
      false,
    );
    expect(
      schema.safeParse({
        ...job,
        salary: { ...salary, evidence: { ...evidence, verificationMethod: 'model_inference' } },
      }).success,
    ).toBe(false);
  });

  it('distinguishes fresh, stale and expired postings', () => {
    expect(assess(schema.parse(job), policy)).toEqual({ kind: 'fresh' });
    expect(assess(schema.parse({ ...job, postedAt: '2026-10-01T12:00:00Z' }), policy)).toEqual({
      kind: 'stale',
      reason: 'posting_expired',
    });
    expect(assess(schema.parse({ ...job, deadlineAt: policy.asOf }), policy)).toEqual({
      kind: 'stale',
      reason: 'deadline_passed',
    });
  });

  it('flags missing dates and unsupported or future evidence', () => {
    expect(assess(schema.parse({ ...job, postedAt: null }), policy).kind).toBe('unverified');
    expect(assess(schema.parse({ ...job, postedAt: '2026-12-04T12:00:00Z' }), policy).kind).toBe(
      'unverified',
    );
    expect(assess(schema.parse({ ...job, evidence: [] }), policy).kind).toBe('unverified');
    expect(
      assess(
        schema.parse({
          ...job,
          evidence: [{ ...evidence, verificationMethod: 'model_inference' }],
        }),
        policy,
      ).kind,
    ).toBe('unverified');
    expect(
      assess(
        schema.parse({
          ...job,
          evidence: [{ ...evidence, retrievedAt: '2026-12-04T12:00:00Z' }],
        }),
        policy,
      ).kind,
    ).toBe('unverified');
  });

  it('rejects unsafe URLs and fractional salary units', () => {
    expect(schema.safeParse({ ...job, applicationUrl: 'http://example.test/apply' }).success).toBe(
      false,
    );
    expect(
      schema.safeParse({
        ...job,
        salary: { minMinor: 1.5, maxMinor: 2, currency: 'GBP', evidence },
      }).success,
    ).toBe(false);
  });
});
