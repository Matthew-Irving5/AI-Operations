import { createHash } from 'node:crypto';
import { decideFinanceOffer, evaluateFinanceOffer } from '@ai-operations/contracts';

/** Identify material changes while ignoring repeat observations and evidence IDs. */
export function fingerprintFinanceOffer(input: unknown, asOf: string): string {
  const offer = evaluateFinanceOffer(input, asOf);
  const material = {
    sourceUrl: new URL(offer.sourceUrl).href,
    sourceAuthority: offer.sourceAuthority,
    conditions: [
      ...new Set(offer.conditions.map((condition) => condition.replace(/\s+/g, ' '))),
    ].sort(),
    deadline: new Date(offer.deadline).toISOString(),
    rewardMinor: offer.rewardMinor,
    costsMinor: offer.costsMinor,
    probabilityBps: offer.probabilityBps,
    currency: offer.currency,
    effort: offer.effort,
    risk: offer.risk,
    uncertainty: offer.uncertainty,
    requirements: offer.requirements
      .map(({ key, result, verification, evidenceIds }) => ({
        key,
        result,
        verified: verification === 'verified' && evidenceIds.length > 0,
      }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
  };
  return createHash('sha256').update(JSON.stringify(material)).digest('hex');
}

/** Only eligible offers with changed material terms warrant new attention. */
export function evaluateFinanceOpportunityAttention(
  input: {
    offer: unknown;
    accountConstraints: unknown;
    openingHistory: unknown[];
    historyComplete: boolean;
    openingKind: 'new_current' | 'new_credit' | 'donor_switch';
    asOf: string;
  },
  previousFingerprint: string | null,
) {
  const decision = decideFinanceOffer(input);
  const fingerprint = fingerprintFinanceOffer(input.offer, input.asOf);
  return Object.freeze({
    decision,
    fingerprint,
    needsAttention: decision.state === 'eligible' && fingerprint !== previousFingerprint,
  });
}
