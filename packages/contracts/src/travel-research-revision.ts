import { z } from 'zod';
import { evidenceReferenceSchema } from './evidence.ts';
import { travelPlanSchema } from './travel-plan.ts';

const id = z.string().uuid();
const revisionReference = z.strictObject({
  id,
  userId: id,
  tripId: id,
  tripRevision: z.int().positive(),
});

/** A historical research snapshot retains original requirements and option-level sources. */
export const travelResearchRevisionSchema = z
  .strictObject({
    plan: travelPlanSchema,
    requirements: z.array(z.strictObject({ id, text: z.string().trim().min(1).max(4000) })),
    report: revisionReference,
    evidence: z.array(evidenceReferenceSchema),
    options: z.array(z.strictObject({ itineraryId: id, evidenceIds: z.array(id) })),
  })
  .superRefine((value, context) => {
    const issue = (path: (string | number)[], message: string) =>
      context.addIssue({ code: 'custom', path, message });
    const trip = value.plan.trip;
    if (
      value.report.userId !== trip.userId ||
      value.report.tripId !== trip.tripId ||
      value.report.tripRevision !== trip.revision
    ) {
      issue(['report'], 'Report must belong to the trip owner and revision');
    }
    const requirementIds = new Set<string>();
    value.requirements.forEach((requirement, index) => {
      if (requirementIds.has(requirement.id))
        issue(['requirements', index], 'Duplicate requirement');
      requirementIds.add(requirement.id);
    });
    const evidenceIds = new Set<string>();
    value.evidence.forEach((evidence, index) => {
      if (evidence.userId !== trip.userId)
        issue(['evidence', index], 'Evidence belongs to another owner');
      if (evidenceIds.has(evidence.id)) issue(['evidence', index], 'Duplicate evidence');
      evidenceIds.add(evidence.id);
    });
    const itineraryIds = new Set(value.plan.itineraries.map((itinerary) => itinerary.id));
    const seenOptions = new Set<string>();
    value.options.forEach((option, index) => {
      if (!itineraryIds.has(option.itineraryId) || seenOptions.has(option.itineraryId))
        issue(['options', index], 'Option must identify a unique itinerary in this revision');
      seenOptions.add(option.itineraryId);
      const seenEvidence = new Set<string>();
      option.evidenceIds.forEach((evidenceId, evidenceIndex) => {
        if (!evidenceIds.has(evidenceId) || seenEvidence.has(evidenceId))
          issue(
            ['options', index, 'evidenceIds', evidenceIndex],
            'Evidence must exist and be unique',
          );
        seenEvidence.add(evidenceId);
      });
    });
    if (seenOptions.size !== itineraryIds.size)
      issue(['options'], 'Every itinerary must have an evidence entry');
  });

export type TravelResearchRevision = z.infer<typeof travelResearchRevisionSchema>;
