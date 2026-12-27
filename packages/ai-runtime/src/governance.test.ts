import { expect, it } from 'vitest';
import { validatePromptGovernance, type ToolPolicy } from './governance';

it('keeps server-routed delegation out of prompt-controlled tool lists', () => {
  const accepts = (tools: ToolPolicy['tools']) =>
    validatePromptGovernance({
      modelRoute: 'gpt-5.6-luna',
      schemaVersion: 1,
      toolPolicyVersion: 1,
      toolPolicy: { version: 1, tools },
    });
  const delegate = { type: 'function', name: 'delegate_to_travel_specialist' };
  const search = { type: 'web_search', name: 'web_search' };
  expect(accepts([])).toBe(true);
  expect(accepts([delegate])).toBe(false);
  expect(accepts([delegate, delegate])).toBe(false);
  expect(accepts([search, search])).toBe(false);
});
