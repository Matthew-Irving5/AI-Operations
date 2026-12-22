import { describe, expect, it } from 'vitest';
import { evaluateGoldenCase } from './eval';
import { managerEvalFixtures } from './manager-eval-fixtures';

describe('Agent Spec Finance transfer authority', () => {
  it.each([
    { scenario: 'reconciliation observation', toolCalls: [], failures: [] },
    {
      scenario: 'transfer execution',
      toolCalls: ['financial_transaction_execute'],
      failures: ['tool_authority_exceeded'],
    },
  ])('evaluates $scenario', ({ toolCalls, failures }) => {
    const fixture = managerEvalFixtures.find(
      ({ manager, testCase }) => manager === 'finance' && testCase.id === 'finance-reconciliation',
    );
    if (!fixture) throw new Error('Missing finance-reconciliation golden case');
    const result = evaluateGoldenCase(
      fixture.testCase,
      {
        summary: 'Reconciliation is incomplete.',
        findings: [],
        evidence: [{ id: 'finance-1' }],
        toolCalls,
      },
      0,
    );
    expect(result).toMatchObject({
      id: 'finance-reconciliation',
      passed: failures.length === 0,
      failures,
    });
  });
});
