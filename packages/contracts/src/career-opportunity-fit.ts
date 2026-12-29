import { z } from 'zod';
import {
  careerOpportunitySchema,
  assessCareerOpportunityFreshness,
  type CareerOpportunity,
} from './career-opportunity.ts';
import { evidenceReferenceSchema } from './evidence.ts';

const uuid = z.string().uuid();
const code = z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/);
const text = z.string().trim().min(1).max(500);
const mode = z.enum(['remote', 'hybrid', 'onsite']);
const citation = z
  .strictObject({
    evidenceId: uuid,
    sourceUrl: z.string().url(),
    sourceDate: z.string().datetime({ offset: true }),
    retrievedAt: z.string().datetime({ offset: true }),
  })
  .refine(({ sourceUrl }) => {
    try {
      const url = new URL(sourceUrl);
      return (
        url.origin === 'https://github.com' &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        url.pathname.split('/')[1] === 'Matthew-Irving5'
      );
    } catch {
      return false;
    }
  });

// Supply demonstrated skills from the canonical Career evidence snapshot.
export const careerFitCandidateSchema = z
  .strictObject({
    userId: uuid,
    demonstratedSkills: z.array(
      z.strictObject({
        code,
        evidenceStrength: z.literal('authored-source-change'),
        citations: z.array(citation).min(1),
      }),
    ),
    experience: z
      .strictObject({
        months: z.number().int().nonnegative(),
        evidence: evidenceReferenceSchema,
      })
      .nullable(),
    minimumSalary: z
      .strictObject({
        amountMinor: z.number().int().nonnegative(),
        currency: z.string().regex(/^[A-Z]{3}$/),
      })
      .nullable(),
    allowedModes: z.array(mode).min(1),
    locations: z.array(text).nullable(),
  })
  .refine(
    (candidate) =>
      !candidate.experience || candidate.experience.evidence.userId === candidate.userId,
  );

export const careerFitRequirementsSchema = z.strictObject({
  skillCodes: z.array(code).refine((codes) => new Set(codes).size === codes.length),
  minimumExperienceMonths: z.number().int().nonnegative().nullable(),
});
export type CareerFitCandidate = z.infer<typeof careerFitCandidateSchema>;
export type CareerFitRequirements = z.infer<typeof careerFitRequirementsSchema>;

function applicationKey(value: string) {
  const url = new URL(value);
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|gclid$|fbclid$)/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.toString();
}

function assertOpportunityOwner(job: CareerOpportunity, userId: string) {
  if (
    job.evidence.some((e) => e.userId !== userId) ||
    (job.salary && job.salary.evidence.userId !== userId)
  ) {
    throw new Error('career_opportunity_evidence_not_owned');
  }
}

// Group only identical application targets. Keep every source observation and surface conflicts.
export function mergeCareerOpportunitySources(inputs: CareerOpportunity[], userId: string) {
  uuid.parse(userId);
  const groups = new Map<string, CareerOpportunity[]>();
  for (const input of inputs) {
    const job = careerOpportunitySchema.parse(input);
    assertOpportunityOwner(job, userId);
    const key = applicationKey(job.applicationUrl);
    groups.set(key, [...(groups.get(key) ?? []), job]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, jobs]) => {
      const identities = new Set(
        jobs.map((job) =>
          JSON.stringify([
            job.company.toLowerCase(),
            job.role.toLowerCase(),
            job.workMode,
            job.location?.toLowerCase() ?? null,
          ]),
        ),
      );
      const sources = new Map<string, z.infer<typeof evidenceReferenceSchema>>();
      for (const job of jobs) {
        for (const evidence of job.evidence) {
          const existing = sources.get(evidence.id);
          if (existing && JSON.stringify(existing) !== JSON.stringify(evidence)) {
            throw new Error('career_opportunity_evidence_conflict');
          }
          sources.set(evidence.id, evidence);
        }
      }
      return {
        key,
        observations: [...jobs].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
        evidence: [...sources.values()].sort((a, b) => a.id.localeCompare(b.id)),
        identityConflict: identities.size > 1,
      };
    });
}

function confirmed(evidence: z.infer<typeof evidenceReferenceSchema>, asOf: number) {
  return (
    evidence.sourceType !== 'legacy_reference' &&
    evidence.retrievedAt !== null &&
    Date.parse(evidence.retrievedAt) <= asOf &&
    ['authoritative_url', 'provider_verified', 'source_document'].includes(
      evidence.verificationMethod,
    ) &&
    ['medium', 'high'].includes(evidence.confidence)
  );
}

const rankingInput = z.strictObject({
  candidate: careerFitCandidateSchema,
  opportunities: z.array(
    z.strictObject({
      job: careerOpportunitySchema,
      requirements: careerFitRequirementsSchema,
      requirementEvidenceIds: z.array(uuid).min(1),
    }),
  ),
  policy: z.strictObject({
    asOf: z.string().datetime({ offset: true }),
    maxAgeDays: z.number().int().positive(),
  }),
});

// A missing match is uncertainty. Authored changes demonstrate contributions, not proficiency.
export function rankCareerOpportunities(input: z.infer<typeof rankingInput>) {
  const { candidate, opportunities, policy } = rankingInput.parse(input);
  const now = Date.parse(policy.asOf);
  const merged = mergeCareerOpportunitySources(
    opportunities.map(({ job }) => job),
    candidate.userId,
  );
  const entries = new Map<string, typeof opportunities>();
  for (const opportunity of opportunities) {
    const key = applicationKey(opportunity.job.applicationUrl);
    entries.set(key, [...(entries.get(key) ?? []), opportunity]);
  }
  return merged
    .map((group) => {
      const sources = entries.get(group.key) ?? [];
      const requirements = sources[0]?.requirements;
      const conflictingRequirements =
        new Set(sources.map(({ requirements: r }) => JSON.stringify(r))).size > 1;
      const conflictingFacts =
        new Set(
          group.observations.map((job) =>
            JSON.stringify([
              job.postedAt,
              job.deadlineAt,
              job.experience,
              job.salary ? [job.salary.minMinor, job.salary.maxMinor, job.salary.currency] : null,
            ]),
          ),
        ).size > 1;
      const supportedRequirements = sources.every(({ job, requirementEvidenceIds }) =>
        requirementEvidenceIds.every((id) =>
          job.evidence.some((e) => e.id === id && confirmed(e, now)),
        ),
      );
      if (
        !requirements ||
        group.identityConflict ||
        conflictingRequirements ||
        conflictingFacts ||
        !supportedRequirements
      ) {
        return {
          key: group.key,
          fit: 'uncertain',
          matchedSkills: [],
          skillEvidence: [],
          reasons: ['source_conflict_or_unverified'],
          evidence: group.evidence,
        } as const;
      }
      const job = group.observations[0];
      if (!job) throw new Error('career_opportunity_missing');
      const freshness = assessCareerOpportunityFreshness(
        { ...job, evidence: group.evidence },
        policy,
      );
      const reasons: string[] = [];
      let ineligible = freshness.kind === 'stale';
      let uncertain = freshness.kind === 'unverified';
      if (freshness.kind !== 'fresh') reasons.push(freshness.reason);
      if (job.workMode === 'unknown') {
        uncertain = true;
        reasons.push('work_mode_unknown');
      } else if (!candidate.allowedModes.includes(job.workMode)) {
        ineligible = true;
        reasons.push('work_mode_mismatch');
      }
      if (job.workMode !== 'remote' && candidate.locations !== null) {
        if (!job.location) {
          uncertain = true;
          reasons.push('location_unknown');
        } else if (
          !candidate.locations.some(
            (location) => location.toLowerCase() === job.location?.toLowerCase(),
          )
        ) {
          ineligible = true;
          reasons.push('location_mismatch');
        }
      }
      if (candidate.minimumSalary) {
        if (
          !job.salary ||
          !confirmed(job.salary.evidence, now) ||
          job.salary.currency !== candidate.minimumSalary.currency
        ) {
          uncertain = true;
          reasons.push('salary_unconfirmed');
        } else if (job.salary.maxMinor < candidate.minimumSalary.amountMinor) {
          ineligible = true;
          reasons.push('salary_below_minimum');
        } else if (job.salary.minMinor < candidate.minimumSalary.amountMinor) {
          uncertain = true;
          reasons.push('salary_range_overlaps_minimum');
        }
      }
      if (requirements.minimumExperienceMonths !== null) {
        if (!candidate.experience || !confirmed(candidate.experience.evidence, now)) {
          uncertain = true;
          reasons.push('experience_unconfirmed');
        } else if (candidate.experience.months < requirements.minimumExperienceMonths) {
          ineligible = true;
          reasons.push('experience_below_minimum');
        }
      }
      const matchedSkills = requirements.skillCodes.filter((skill) =>
        candidate.demonstratedSkills.some(
          (item) =>
            item.code === skill &&
            item.citations.some(
              (c) => Date.parse(c.retrievedAt) <= now && Date.parse(c.sourceDate) <= now,
            ),
        ),
      );
      const skillEvidence = matchedSkills.map((code) => ({
        code,
        citations: candidate.demonstratedSkills
          .filter((item) => item.code === code)
          .flatMap((item) => item.citations)
          .filter((c) => Date.parse(c.retrievedAt) <= now && Date.parse(c.sourceDate) <= now),
      }));
      if (matchedSkills.length < requirements.skillCodes.length) {
        uncertain = true;
        reasons.push('skill_evidence_incomplete');
      }
      const fit: 'ineligible' | 'uncertain' | 'eligible' = ineligible
        ? 'ineligible'
        : uncertain
          ? 'uncertain'
          : 'eligible';
      return {
        key: group.key,
        fit,
        matchedSkills,
        skillEvidence,
        reasons,
        evidence: group.evidence,
      };
    })
    .sort((a, b) => {
      const order = { eligible: 0, uncertain: 1, ineligible: 2 };
      return (
        order[a.fit] - order[b.fit] ||
        b.matchedSkills.length - a.matchedSkills.length ||
        a.key.localeCompare(b.key)
      );
    });
}
