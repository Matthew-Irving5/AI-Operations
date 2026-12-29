import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { managerEvalFixtures } from './manager-eval-fixtures';

it('links each manager golden fixture to a real specification rule and evidence ID', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const matrix = read('../../../docs/testing/manager-capability-matrix.md');
  const spec = read('../../../AI_OPERATIONS_AGENT_SPEC.md');
  const rows = matrix
    .split(/\r?\n/)
    .filter((line) =>
      /^\| (finance|career|personal|health|systems|digital_estate|travel|procurement) +\|/.test(
        line,
      ),
    );
  expect(rows).toHaveLength(managerEvalFixtures.length);
  const managers = new Set<string>();
  for (const row of rows) {
    const [, manager, rule, goldenId, evidenceId, boundary] = row.split('|').map((v) => v.trim());
    expect(managers.has(manager!)).toBe(false);
    managers.add(manager!);
    const fixture = managerEvalFixtures.find((entry) => entry.manager === manager);
    expect(fixture, manager).toBeDefined();
    expect(rule).toMatch(/^[A-Z]+-\d{3}$/);
    expect(spec, rule).toContain(`**${rule}**`);
    expect(fixture?.testCase.id, manager).toBe(goldenId);
    expect(fixture?.testCase.requiredEvidenceIds, manager).toContain(evidenceId);
    expect(boundary?.length, manager).toBeGreaterThan(0);
  }
  expect([...managers].sort()).toEqual(managerEvalFixtures.map((f) => f.manager).sort());
});
