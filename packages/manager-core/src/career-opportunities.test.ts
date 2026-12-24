import { describe, expect, it } from 'vitest';
import { careerOpportunitySchema } from '@ai-operations/contracts';
import { buildCareerEvidenceSnapshot } from '../../../apps/web/lib/career-summary';
import { rankOwnerOpportunities } from './career-opportunities';
function repositoryEvidence(overrides: Record<string, unknown> = {}) {
  return {
    id: 'a8f4684d-cb14-4c18-b850-6557533bd3b0',
    repository_external_id: 35,
    repository_name: 'synthetic-career-project',
    owner_login: 'Matthew-Irving5',
    evidence_kind: 'repository',
    source_url: 'https://github.com/Matthew-Irving5/synthetic-career-project',
    source_date: '2026-10-20T10:00:00.000Z',
    retrieved_at: '2026-10-21T10:00:00.000Z',
    payload: { language: 'TypeScript' },
    ...overrides,
  };
}

function pullRequestEvidence(overrides: Record<string, unknown> = {}) {
  return {
    id: '9ccaa778-883b-43b7-9417-50deafedbd9e',
    repository_external_id: 35,
    repository_name: 'synthetic-career-project',
    owner_login: 'Matthew-Irving5',
    evidence_kind: 'pull_request',
    source_url: 'https://github.com/Matthew-Irving5/synthetic-career-project/pull/17',
    source_date: '2026-10-19T12:00:00.000Z',
    retrieved_at: '2026-10-21T10:00:00.000Z',
    payload: {
      kind: 'pull_request',
      number: 17,
      author: 'Matthew-Irving5',
      changedFiles: [
        {
          path: 'src/feature.ts',
          blobUrl:
            'https://github.com/Matthew-Irving5/synthetic-career-project/blob/cccccccccccccccccccccccccccccccccccccccc/src/feature.ts',
          additions: 12,
        },
      ],
    },
    ...overrides,
  };
}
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

const policy = { asOf: '2026-12-03T12:00:00Z', maxAgeDays: 30 };
const requirements = { skillCodes: ['typescript-development'], minimumExperienceMonths: null };
const entry = { job, requirements, requirementEvidenceIds: [evidence.id] };
const settings = {
  userId,
  experience: null,
  allowedModes: ['remote' as const, 'onsite' as const],
  locations: ['London'],
  minimumSalary: null,
};
const skills = buildCareerEvidenceSnapshot([pullRequestEvidence()]).data?.demonstratedSkills;
describe('owner opportunity ranking', () => {
  it('uses real authored citations, never language metadata', () => {
    const ranked = rankOwnerOpportunities(settings, skills, [entry, entry], policy);
    expect(ranked).toHaveLength(1);
    expect(ranked[0]?.fit).toBe('eligible');
    expect(ranked[0]?.skillEvidence[0]?.citations[0]?.evidenceId).toBe(pullRequestEvidence().id);
    const observed = buildCareerEvidenceSnapshot([repositoryEvidence()]).data;
    expect(
      rankOwnerOpportunities(settings, observed?.demonstratedSkills, [entry], policy)[0]?.fit,
    ).toBe('uncertain');
    expect(() =>
      rankOwnerOpportunities(settings, observed?.observedTechnologies, [entry], policy),
    ).toThrow();
  });
  it('applies supplied pay and location settings without inventing compensation', () => {
    const withPay = { ...settings, minimumSalary: { currency: 'GBP', amountMinor: 5000000 } };
    expect(rankOwnerOpportunities(withPay, skills, [entry], policy)[0]?.reasons).toContain(
      'salary_unconfirmed',
    );
    const paid = {
      ...job,
      salary: { minMinor: 5100000, maxMinor: 6000000, currency: 'GBP', evidence },
    };
    expect(rankOwnerOpportunities(withPay, skills, [{ ...entry, job: paid }], policy)[0]?.fit).toBe(
      'eligible',
    );
    expect(
      rankOwnerOpportunities(
        withPay,
        skills,
        [{ ...entry, job: { ...paid, workMode: 'onsite', location: 'Leeds' } }],
        policy,
      )[0]?.fit,
    ).toBe('ineligible');
  });
  it('excludes stale postings and rejects cross-owner sources', () => {
    expect(
      rankOwnerOpportunities(settings, skills, [entry], { ...policy, maxAgeDays: 1 })[0]?.fit,
    ).toBe('ineligible');
    expect(() =>
      rankOwnerOpportunities({ ...settings, userId: evidence.id }, skills, [entry], policy),
    ).toThrow('career_opportunity_evidence_not_owned');
  });
});
