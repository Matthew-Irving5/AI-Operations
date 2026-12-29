import { describe, expect, it } from 'vitest';
import { assessTechnologyRadarRecommendation as assess } from './technology-radar-recommendation.ts';

const timestamp = '2026-12-01T12:00:00Z';
const observation = {
  claim: 'Synthetic release adds evaluation',
  category: 'evaluation tooling',
  maturity: 'preview',
  overlap: 'Existing runner',
  publishedAt: timestamp,
  retrievedAt: timestamp,
  rationale: 'Synthetic release notes',
  status: 'verified',
  evidence: {
    contractVersion: 1,
    id: '6056f246-3a7d-4d81-9a7d-c7005c914967',
    userId: '11b56536-e2d1-42f0-bd8c-62bf4a90ae5e',
    sourceType: 'external_url',
    sourceObjectId: null,
    researchSourceId: null,
    sourceRecordTable: null,
    sourceRecordId: null,
    sourceUrl: 'https://example.test/release',
    sourceKey: null,
    title: 'Synthetic release',
    sha256: null,
    capturedAt: null,
    retrievedAt: timestamp,
    verificationMethod: 'authoritative_url',
    confidence: 'high',
    expiresAt: null,
    workflowRunId: null,
    aiCallId: null,
    traceEventId: null,
    promptVersionId: null,
    modelId: null,
    provenance: {},
    createdAt: timestamp,
  },
};
const plan = {
  disposable: true,
  productionCredentials: false,
  personalData: false,
  userMachineAccess: false,
  cpuLimit: 2,
  memoryMiBLimit: 1024,
  timeoutSeconds: 120,
  network: 'deny',
  captureArtifacts: true,
  destroyAfterRun: true,
};

describe('technology radar recommendation boundary', () => {
  it('recommends supported observations without executing or installing', () => {
    expect(assess({ mode: 'recommendation', observation })).toEqual({ kind: 'recommendation' });
    expect(() => assess({ mode: 'install', observation })).toThrow();
  });

  it('keeps unconfirmed claims on watch even when a sandbox is requested', () => {
    expect(
      assess({
        mode: 'isolated_sandbox_plan',
        observation: { ...observation, status: 'uncertain', evidence: null },
        plan,
      }),
    ).toEqual({ kind: 'watch', reason: 'evidence_unconfirmed' });
    expect(() =>
      assess({
        mode: 'recommendation',
        observation: { ...observation, evidence: null },
      }),
    ).toThrow();
  });

  it('requires disposable, bounded isolation for a plan', () => {
    expect(assess({ mode: 'isolated_sandbox_plan', observation, plan })).toEqual({
      kind: 'sandbox_plan',
      plan,
    });
    for (const change of [
      { productionCredentials: true },
      { personalData: true },
      { userMachineAccess: true },
      { network: 'unrestricted' },
      { disposable: false },
      { timeoutSeconds: 0 },
      { destroyAfterRun: false },
      { command: 'untrusted' },
    ]) {
      expect(() =>
        assess({ mode: 'isolated_sandbox_plan', observation, plan: { ...plan, ...change } }),
      ).toThrow();
    }
  });
});
