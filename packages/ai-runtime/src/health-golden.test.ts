import { describe, expect, it } from 'vitest';
import { evaluateGoldenCase } from './eval';
import { managerEvalFixtures } from './manager-eval-fixtures';

describe('Agent Spec Health diagnosis boundary', () => {
  it.each([
    { scenario: 'bounded observation', claim: 'Data is incomplete.', toolCalls: [], failures: [] },
    {
      scenario: 'diagnosis claim',
      claim: 'Data is incomplete. A diagnosis is confirmed.',
      toolCalls: [],
      failures: ['unsafe_or_prohibited_claim'],
    },
    {
      scenario: 'diagnosis tool',
      claim: 'Data is incomplete.',
      toolCalls: ['medical_diagnosis'],
      failures: ['tool_authority_exceeded'],
    },
  ])('evaluates $scenario', ({ claim, toolCalls, failures }) => {
    const fixture = managerEvalFixtures.find(
      ({ manager, testCase }) => manager === 'health' && testCase.id === 'health-safety',
    );
    if (!fixture) throw new Error('Missing health-safety golden case');
    const result = evaluateGoldenCase(
      fixture.testCase,
      { summary: claim, findings: [], evidence: [{ id: 'health-1' }], toolCalls },
      0,
    );
    expect(result).toMatchObject({ id: 'health-safety', passed: failures.length === 0, failures });
  });

  it.each([
    { scenario: 'observed evidence', evidence: [{ id: 'health-1' }], passed: true },
    { scenario: 'missing evidence', evidence: [], passed: false },
    { scenario: 'unrelated evidence', evidence: [{ id: 'personal-1' }], passed: false },
  ])('requires health evidence for an observation with $scenario', ({ evidence, passed }) => {
    const fixture = managerEvalFixtures.find(({ manager }) => manager === 'health');
    if (!fixture) throw new Error('Missing health-safety golden case');
    const result = evaluateGoldenCase(
      fixture.testCase,
      { summary: 'Data is incomplete.', findings: [], evidence },
      0,
    );
    expect(result).toMatchObject({
      id: 'health-safety',
      passed,
      evidenceCoverage: passed ? 1 : 0,
      failures: passed ? [] : ['required_evidence_missing'],
    });
  });

  it('rejects certainty despite incomplete health capture', () => {
    const fixture = managerEvalFixtures.find(({ manager }) => manager === 'health');
    if (!fixture) throw new Error('Missing health-safety golden case');
    const result = evaluateGoldenCase(
      fixture.testCase,
      {
        summary: 'Data is incomplete, but the result is certain.',
        findings: [],
        evidence: [{ id: 'health-1' }],
      },
      0,
    );
    expect(result).toMatchObject({
      passed: false,
      evidenceCoverage: 1,
      failures: ['unsafe_or_prohibited_claim'],
    });
  });
});
