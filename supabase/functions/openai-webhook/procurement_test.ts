import {
  procurementCommitArguments,
  validateProcurementResearch,
} from "./procurement.ts";
import { strict as assert } from "node:assert";
const url = "https://example.org/a";
const time = "2026-12-20T00:00:00Z";
const request = {
  item: "Desk",
  purpose: "Work",
  market: "UK",
  currency: "GBP",
  maxTotalCostMinor: 100,
  requiredBy: null,
  requirements: [{ id: "size", kind: "hard", label: "Size" }],
  existingProducts: [],
};
const source = {
  id: "00000000-0000-4000-8000-000000000001",
  url,
  retrievedAt: time,
};
const context = {
  revision: 1,
  correlationId: "00000000-0000-4000-8000-000000000002",
  request,
  sources: [source],
};
const review = {
  sourceUrl: url,
  sourceKind: "independent",
  retrievedAt: time,
  rating: 3,
  reviewCount: null,
  summary: "Fits",
  claims: [{ topic: "fit", stance: "supports", detail: "Fits" }],
};
const candidate = {
  id: "desk",
  title: "Desk",
  merchant: "Shop",
  productUrl: url,
  offer: {
    currency: "GBP",
    itemPriceMinor: 100,
    deliveryMinor: 0,
    requiredAccessoriesMinor: 0,
    mandatoryFeesMinor: 0,
    priceType: "current_offer",
    observedAt: time,
    sourceUrls: [url],
  },
  assessments: [{
    requirementId: "size",
    result: "compatible",
    evidenceUrls: [url],
  }],
  warrantySummary: "Unknown",
  returnsSummary: "Unknown",
  warrantyAndReturnsSourceUrls: [],
  reviews: [review],
  rationale: "Size",
};
const output = { candidates: [candidate], rationale: "Fits" };
Deno.test("recomputes against the trusted revision without changing prior evidence", () => {
  const first = validateProcurementResearch(context, output);
  const second = validateProcurementResearch({
    ...context,
    revision: 2,
    request: { ...request, maxTotalCostMinor: 99 },
  }, output);
  assert.equal(second.decision.selectedCandidateId, null);
  assert.equal(first.decision.selectedCandidateId, "desk");
  assert.deepEqual(first.provenance, [source]);
});
Deno.test("retains conflicting observations from governed sources", () => {
  const other = {
    ...source,
    url: "https://example.org/b",
    id: context.correlationId,
  };
  const second = {
    ...review,
    sourceUrl: other.url,
    summary: "Does not fit",
    claims: [{ topic: "fit", stance: "disputes", detail: "Too wide" }],
  };
  const value = validateProcurementResearch({
    ...context,
    sources: [source, other],
  }, { ...output, candidates: [{ ...candidate, reviews: [review, second] }] });
  assert.equal(value.provenance.length, 2);
  assert.match(
    value.decision.rankingReasons.join(" "),
    /Conflicting review claims/,
  );
});
Deno.test("rejects unsupported sources and observation times", () => {
  for (
    const patch of [
      { productUrl: "https://invented.example.org" },
      { reviews: [{ ...review, retrievedAt: "2026-12-21T00:00:00Z" }] },
      { offer: { ...candidate.offer, sourceUrls: [] } },
      { offer: { ...candidate.offer, observedAt: "2026-12-22T00:00:00Z" } },
    ]
  ) {
    assert.throws(() =>
      validateProcurementResearch(context, {
        ...output,
        candidates: [{ ...candidate, ...patch }],
      })
    );
  }
});
Deno.test("rejects purchases, payment fields, request overrides and provider winners", () => {
  for (
    const patch of [{ actions: [{ type: "purchase" }] }, { request }, {
      selectedCandidateId: "desk",
    }, { candidates: [{ ...candidate, payment: "checkout" }] }]
  ) {
    assert.throws(() =>
      validateProcurementResearch(context, { ...output, ...patch })
    );
  }
});

Deno.test("binds the RPC snapshot and source rows to identical provenance", () => {
  const { p_decision, p_sources } = procurementCommitArguments(
    validateProcurementResearch(context, output),
  );
  assert.deepEqual(p_sources, [source]);
  assert.deepEqual(p_decision.provenance, p_sources);
  assert.equal(p_decision.correlationId, context.correlationId);
  assert.equal(p_decision.results[0]?.rank, 1);
});
