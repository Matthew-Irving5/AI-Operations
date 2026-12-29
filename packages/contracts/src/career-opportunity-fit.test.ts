import { describe, expect, it } from 'vitest';
import { careerOpportunitySchema } from './career-opportunity.ts';
import {
  careerFitCandidateSchema,
  mergeCareerOpportunitySources,
  rankCareerOpportunities,
} from './career-opportunity-fit.ts';

const userId = '11b56536-e2d1-42f0-bd8c-62bf4a90ae5e';
const evidence = {
  contractVersion: 1,
  id: '6056f246-3a7d-4d81-9a7d-c7005c914967',
  userId,
  sourceType: 'external_url',
  sourceObjectId: null,
  researchSourceId: null,
  sourceRecordTable: null,
  sourceRecordId: null,
  sourceUrl: 'https://example.test/jobs/123',
  sourceKey: null,
  title: 'Synthetic posting',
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
} as const;
const job = careerOpportunitySchema.parse({
  company: 'Synthetic company',
  role: 'Engineer',
  workMode: 'remote',
  location: null,
  experience: null,
  salary: null,
  postedAt: '2026-12-01T12:00:00Z',
  applicationUrl: 'https://example.test/jobs/123/apply',
  deadlineAt: null,
  evidence: [evidence],
  uncertainty: [],
});
const candidate = careerFitCandidateSchema.parse({
  userId,
  demonstratedSkills: [
    {
      code: 'typescript-development',
      evidenceStrength: 'authored-source-change',
      citations: [
        {
          evidenceId: '00000000-0000-4000-8000-000000000133',
          sourceUrl: 'https://github.com/Matthew-Irving5/synthetic/pull/1',
          sourceDate: '2026-11-01T12:00:00Z',
          retrievedAt: '2026-12-02T12:00:00Z',
        },
      ],
    },
  ],
  experience: null,
  minimumSalary: null,
  allowedModes: ['remote'],
  locations: null,
});
const policy = { asOf: '2026-12-03T12:00:00Z', maxAgeDays: 30 };
const requirements = { skillCodes: ['typescript-development'], minimumExperienceMonths: null };
const entry = { job, requirements, requirementEvidenceIds: [evidence.id] };

describe('career opportunity source merging and fit', () => {
  it('merges tracking variants while retaining source provenance', () => {
    const other = {
      ...evidence,
      id: 'ca49be84-66fc-497b-9d1c-dcad2b2acb82',
      sourceUrl: 'https://example.test/other/123',
    };
    const duplicate = {
      ...job,
      applicationUrl: job.applicationUrl + '?utm_source=synthetic#details',
      evidence: [other],
    };
    const merged = mergeCareerOpportunitySources([job, duplicate], userId);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.evidence.map((e) => e.id)).toEqual([other.id, evidence.id].sort());
    expect(merged[0]?.identityConflict).toBe(false);
    const ranked = rankCareerOpportunities({
      candidate,
      policy,
      opportunities: [entry, { job: duplicate, requirements, requirementEvidenceIds: [other.id] }],
    });
    expect(ranked).toHaveLength(1);
    expect(ranked[0]?.fit).toBe('eligible');
    expect(ranked[0]?.skillEvidence[0]?.citations).toHaveLength(1);
  });

  it('flags conflicting identities and refuses foreign evidence', () => {
    const conflicting = { ...job, role: 'Different role' };
    expect(
      rankCareerOpportunities({
        candidate,
        policy,
        opportunities: [entry, { ...entry, job: conflicting }],
      })[0]?.fit,
    ).toBe('uncertain');
    expect(() =>
      mergeCareerOpportunitySources(
        [
          {
            ...job,
            evidence: [{ ...evidence, userId: '00000000-0000-4000-8000-000000000132' }],
          },
        ],
        userId,
      ),
    ).toThrow('career_opportunity_evidence_not_owned');
  });

  it('uses authored citations and does not invent salary or experience', () => {
    const result = rankCareerOpportunities({
      candidate: { ...candidate, minimumSalary: { amountMinor: 5000000, currency: 'GBP' } },
      policy,
      opportunities: [{ ...entry, requirements: { ...requirements, minimumExperienceMonths: 24 } }],
    })[0];
    expect(result?.fit).toBe('uncertain');
    expect(result?.reasons).toEqual(['salary_unconfirmed', 'experience_unconfirmed']);
    expect(result?.matchedSkills).toEqual(['typescript-development']);
    expect(
      careerFitCandidateSchema.safeParse({
        ...candidate,
        demonstratedSkills: [
          {
            ...candidate.demonstratedSkills[0],
            citations: [
              {
                ...candidate.demonstratedSkills[0]?.citations[0],
                sourceUrl: 'https://github.com/unapproved/synthetic/pull/1',
              },
            ],
          },
        ],
      }).success,
    ).toBe(false);
  });

  it('ranks fresh remote fit ahead of local mismatch and stale postings', () => {
    const results = rankCareerOpportunities({
      candidate,
      policy,
      opportunities: [
        entry,
        {
          ...entry,
          job: {
            ...job,
            workMode: 'onsite',
            location: 'London',
            applicationUrl: 'https://example.test/jobs/456',
          },
        },
        {
          ...entry,
          job: {
            ...job,
            postedAt: '2026-10-01T12:00:00Z',
            applicationUrl: 'https://example.test/jobs/789',
          },
        },
      ],
    });
    expect(results.map((result) => result.fit)).toEqual(['eligible', 'ineligible', 'ineligible']);
    expect(results[1]?.reasons).toContain('work_mode_mismatch');
    expect(results[2]?.reasons).toContain('posting_expired');
  });
});
