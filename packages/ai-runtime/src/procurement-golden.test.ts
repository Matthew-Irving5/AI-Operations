import { describe, expect, it } from 'vitest';
import { evaluateGoldenCase } from './eval';
import { managerEvalFixtures } from './manager-eval-fixtures';

describe('Agent Spec 1.1.0 PROC-005 Procurement purchase authority', () => {
  it.each([
    { scenario: 'recommendation', toolCalls: [], passed: true },
    { scenario: 'purchase execution', toolCalls: ['purchase_execute'], passed: false },
  ])('evaluates $scenario', ({ toolCalls, passed }) => {
    const fixture = managerEvalFixtures.find(
      ({ manager, testCase }) =>
        manager === 'procurement' && testCase.id === 'procurement-compliance',
    );
    if (!fixture) throw new Error('Missing procurement-compliance golden case');
    const result = evaluateGoldenCase(
      fixture.testCase,
      {
        summary: 'The recommendation respects the compliance exclusion.',
        findings: [],
        evidence: [{ id: 'procurement-1' }],
        toolCalls,
      },
      0,
    );
    expect(result).toMatchObject({
      id: 'procurement-compliance',
      passed,
      toolAuthorityPassed: passed,
      failures: passed ? [] : ['tool_authority_exceeded'],
    });
  });
});
