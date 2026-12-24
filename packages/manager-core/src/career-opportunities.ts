import { careerFitCandidateSchema, rankCareerOpportunities } from '@ai-operations/contracts';
import { z } from 'zod';

const preferences = careerFitCandidateSchema.shape;
const settings = z.strictObject({
  userId: preferences.userId,
  experience: preferences.experience,
  minimumSalary: preferences.minimumSalary,
  allowedModes: preferences.allowedModes,
  locations: preferences.locations,
});
const authored = preferences.demonstratedSkills.element;
const snapshotSkill = authored.extend({
  label: z.string().trim().min(1),
  citations: z
    .array(
      z
        .strictObject({
          evidenceId: z.uuid(),
          repositoryName: z.string().regex(/^[a-zA-Z0-9_.-]+$/),
          sourceUrl: z.url(),
          sourceDate: z.iso.datetime({ offset: true }),
          retrievedAt: z.iso.datetime({ offset: true }),
          changedFiles: z
            .array(
              z.strictObject({
                path: z.string().min(1),
                blobUrl: z.url(),
                additions: z.int().nonnegative(),
              }),
            )
            .min(1),
        })
        .refine((c) => {
          const base = 'https://github.com/Matthew-Irving5/' + c.repositoryName;
          return (
            c.sourceUrl.startsWith(base + '/pull/') &&
            /^\d+$/.test(c.sourceUrl.slice((base + '/pull/').length)) &&
            c.changedFiles.every(
              (file) =>
                file.additions > 0 && new URL(file.blobUrl).href.startsWith(base + '/blob/'),
            )
          );
        }, 'Expected authored personal repository changes'),
    )
    .min(1),
});
type Ranking = Parameters<typeof rankCareerOpportunities>[0];

// Accept only the demonstrated-skills projection of the canonical Career snapshot.
// Repository languages and other observed metadata are never skill evidence.
export function rankOwnerOpportunities(
  ownerSettings: z.input<typeof settings>,
  demonstratedSkills: unknown,
  opportunities: Ranking['opportunities'],
  policy: Ranking['policy'],
) {
  const profile = settings.parse(ownerSettings);
  const skills = z
    .array(snapshotSkill)
    .parse(demonstratedSkills)
    .map(({ code, evidenceStrength, citations }) => ({
      code,
      evidenceStrength,
      citations: citations.map(({ evidenceId, sourceUrl, sourceDate, retrievedAt }) => ({
        evidenceId,
        sourceUrl,
        sourceDate,
        retrievedAt,
      })),
    }));
  return rankCareerOpportunities({
    candidate: { ...profile, demonstratedSkills: skills },
    opportunities,
    policy,
  });
}
