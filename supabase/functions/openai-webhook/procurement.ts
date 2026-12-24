import { z } from "zod";
import {
  procurementCandidateSchema,
  procurementDecisionInputSchema,
  procurementDecisionRecordSchema,
  procurementLaunchRequestSchema,
} from "@ai-operations/contracts";
import { evaluateProcurementDecision } from "../../../packages/manager-core/src/procurement.ts";

const contextSchema = z.strictObject({
  request: procurementLaunchRequestSchema,
  revision: z.int().positive(),
  correlationId: z.uuid(),
  sources: z.array(
    z.strictObject({
      id: z.uuid(),
      url: z.url({ protocol: /^https$/ }),
      retrievedAt: z.iso.datetime({ offset: true }),
    }),
  ).min(1)
    .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length),
});
const researchSchema = z.strictObject({
  candidates: z.array(procurementCandidateSchema).min(1).max(20),
  rationale: z.string().trim().min(1),
});

// Only the governed context supplies the request, revision and evidence inventory.
// Provider output cannot specify actions, winners, totals or ranks.
export function validateProcurementResearch(context: unknown, output: unknown) {
  const { request, revision, correlationId, sources } = contextSchema.parse(
    context,
  );
  const input = procurementDecisionInputSchema.parse({
    request,
    ...researchSchema.parse(output),
  });
  const {
    results,
    selectedCandidateId,
    bestValueCandidateId,
    rankingReasons,
    sources: references,
  } = evaluateProcurementDecision(input);
  const used = new Set(references.flatMap((row) => row.urls));
  const provenance = sources.filter((source) => used.has(source.url));
  if (new Set(provenance.map((source) => source.url)).size !== used.size) {
    throw new Error("Unrecognized procurement source");
  }
  for (const candidate of input.candidates) {
    const { offer, reviews, sellerEvidence, aftercare } = candidate;
    if (offer.priceType === "current_offer" && !offer.sourceUrls.length) {
      throw new Error("Missing current offer source");
    }
    for (const observation of [...reviews, sellerEvidence, aftercare]) {
      if (
        observation &&
        !provenance.some((source) =>
          source.url === observation.sourceUrl &&
          Date.parse(source.retrievedAt) === Date.parse(observation.retrievedAt)
        )
      ) throw new Error("Unsupported procurement retrieval time");
    }
    if (
      offer.observedAt &&
      !offer.sourceUrls.some((url) =>
        provenance.some((source) =>
          source.url === url &&
          Date.parse(source.retrievedAt) >= Date.parse(offer.observedAt!)
        )
      )
    ) throw new Error("Unsupported offer observation");
  }
  const decision = procurementDecisionRecordSchema.parse({
    ...input,
    version: 1,
    results,
    selectedCandidateId,
    bestValueCandidateId,
    rankingReasons,
  });
  return { revision, correlationId, provenance, decision };
}

// Matches the two JSON arguments of commit_instrumented_ai_procurement_report_with_queue.
// The run owns the revision link, so a provider cannot choose the predecessor.
export function procurementCommitArguments(
  research: ReturnType<typeof validateProcurementResearch>,
) {
  const { decision, correlationId, provenance } = research;
  if (
    provenance.length > 100 ||
    decision.candidates.some((c) => c.title.length > 300)
  ) throw new Error("Procurement snapshot exceeds storage bounds");
  return {
    p_decision: { ...decision, correlationId, provenance },
    p_sources: provenance,
  };
}
