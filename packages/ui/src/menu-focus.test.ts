import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('gives the native Menu summary a visible focus-token outline', () => {
  const css = readFileSync(new URL('./components.css', import.meta.url), 'utf8');
  expect(css).toMatch(
    /\.ui-menu__trigger:focus-visible\s*\{\s*outline:\s*2px solid var\(--focus\);\s*outline-offset:\s*2px;\s*\}/,
  );
});
