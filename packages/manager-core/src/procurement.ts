import {
  procurementDecisionInputSchema,
  type ProcurementDecisionInput,
  type ProcurementCandidateResult,
  type ProcurementCandidate,
} from '@ai-operations/contracts';

function compareId(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function assess(
  { id, offer, assessments }: ProcurementCandidate,
  request: ProcurementDecisionInput['request'],
) {
  const parts = [
    offer.itemPriceMinor,
    offer.deliveryMinor,
    offer.requiredAccessoriesMinor,
    offer.mandatoryFeesMinor,
  ];
  const totalCostMinor = parts.includes(null)
    ? null
    : parts.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  if (totalCostMinor !== null && !Number.isSafeInteger(totalCostMinor))
    throw new RangeError('Unsafe all-in cost for ' + id);
  const priceConfidence: ProcurementCandidateResult['priceConfidence'] =
    totalCostMinor === null
      ? 'unknown'
      : offer.priceType === 'current_offer'
        ? offer.sourceUrls.length
          ? 'current_verified'
          : 'unknown'
        : offer.priceType === 'historical'
          ? 'historical'
          : 'indicative';
  const unknown: string[] = [],
    failed: string[] = [],
    preferences: string[] = [];
  let preferenceScore = 0;
  for (const req of request.requirements) {
    const outcome = assessments.find((a) => a.requirementId === req.id)?.result ?? 'unknown';
    if (req.kind === 'preference') {
      if (outcome === 'compatible') preferenceScore += req.weight;
      else preferences.push(req.label + ' (' + outcome + ', 0)');
    } else if (outcome !== 'compatible') {
      (outcome === 'unknown' ? unknown : failed).push(req.label + ': ' + outcome);
    }
  }
  if (totalCostMinor === null) unknown.push('Incomplete all-in cost');
  else if (totalCostMinor > request.maxTotalCostMinor) failed.push('Above budget');
  const status = unknown.length
    ? 'unresolved'
    : failed.length
      ? 'excluded'
      : priceConfidence !== 'current_verified'
        ? 'unresolved'
        : 'eligible';
  const result: ProcurementCandidateResult = {
    candidateId: id,
    totalCostMinor,
    priceConfidence,
    preferenceScore,
    status,
    rank: null,
    exclusionReasons: [
      ...unknown,
      ...failed,
      ...(priceConfidence === 'current_verified' ? [] : ['Current sourced price required']),
    ],
  };
  return { result, preferences };
}

function evidenceNotes(c: ProcurementCandidate) {
  const notes = [
    'Seller ' + c.merchant + ' quality: ' + (c.sellerEvidence?.quality ?? 'unknown'),
    'Warranty cost (minor units): ' + (c.aftercare?.warrantyCostMinor ?? 'unknown'),
    'Return cost (minor units): ' + (c.aftercare?.returnCostMinor ?? 'unknown'),
  ];
  if (!c.reviews.length) notes.push('Review evidence unknown');
  const support = new Set<string>(),
    disputes = new Set<string>();
  for (const review of c.reviews) {
    notes.push(review.sourceKind + ' sample: ' + (review.sampleQuality ?? 'unknown'));
    for (const claim of review.claims ?? []) {
      (claim.stance === 'supports' ? support : disputes).add(claim.topic);
    }
  }
  for (const topic of support)
    if (disputes.has(topic)) notes.push('Conflicting review claims: ' + topic);
  return notes;
}
export function evaluateProcurementDecision(input: ProcurementDecisionInput) {
  // Complete missing evidence explicitly before applying the strict persisted shape.
  const { request, candidates } = procurementDecisionInputSchema.parse({
    ...input,
    candidates: input.candidates.map((c) => ({
      ...c,
      offer: {
        ...c.offer,
        itemPriceMinor: c.offer.itemPriceMinor ?? null,
        deliveryMinor: c.offer.deliveryMinor ?? null,
        requiredAccessoriesMinor: c.offer.requiredAccessoriesMinor ?? null,
        mandatoryFeesMinor: c.offer.mandatoryFeesMinor ?? null,
      },
      assessments: [
        ...c.assessments,
        ...input.request.requirements
          .filter((r) => !c.assessments.some((a) => a.requirementId === r.id))
          .map((r) => ({ requirementId: r.id, result: 'unknown', evidenceUrls: [] })),
      ],
    })),
  });
  candidates.sort((a, b) => compareId(a.id, b.id));
  const assessed = candidates.map((c) => assess(c, request));
  const results = assessed.map((a) => a.result);
  const byCost = (a: ProcurementCandidateResult, b: ProcurementCandidateResult) =>
    (a.totalCostMinor ?? 0) - (b.totalCostMinor ?? 0) || compareId(a.candidateId, b.candidateId);
  const rankedShortlist = results
    .filter((r) => r.status === 'eligible')
    .sort((a, b) => b.preferenceScore - a.preferenceScore || byCost(a, b));
  rankedShortlist.forEach((r, i) => {
    r.rank = i + 1;
  });
  const selectedCandidateId = rankedShortlist[0]?.candidateId ?? null;
  const bestValueCandidateId = [...rankedShortlist].sort(byCost)[0]?.candidateId ?? null;
  const rankingReasons = [
    selectedCandidateId
      ? 'Ranked by preference score, then all-in cost, then ID. Best value uses cost then ID.'
      : 'No eligible offers.',
    ...assessed.map(({ result: r, preferences }, index) =>
      [
        r.candidateId,
        r.status,
        'score ' + r.preferenceScore,
        ...preferences,
        ...evidenceNotes(candidates[index]!),
        ...r.exclusionReasons,
      ].join(' · '),
    ),
  ];
  return {
    results,
    rankedShortlist,
    selectedCandidateId,
    bestValueCandidateId,
    rankingReasons,
    sources: candidates.map((c) => ({
      candidateId: c.id,
      urls: [
        ...new Set([
          c.productUrl,
          ...(c.sellerEvidence ? [c.sellerEvidence.sourceUrl] : []),
          ...(c.aftercare ? [c.aftercare.sourceUrl] : []),
          ...c.offer.sourceUrls,
          ...c.assessments.flatMap((a) => a.evidenceUrls),
          ...c.reviews.map((r) => r.sourceUrl),
          ...c.warrantyAndReturnsSourceUrls,
        ]),
      ],
    })),
  };
}
