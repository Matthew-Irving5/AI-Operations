import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('keeps the tooltip centered and stationary when reduced motion is requested', () => {
  const css = readFileSync(new URL('./components.css', import.meta.url), 'utf8');
  expect(css).toMatch(
    /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\.ui-tooltip__content\s*\{\s*transform:\s*translateY\(0\) translateX\(-50%\);\s*\}/,
  );
  expect(css).toMatch(
    /\.ui-tooltip:focus-within \.ui-tooltip__content\s*\{\s*opacity:\s*1;\s*transform:\s*translateY\(0\) translateX\(-50%\);/,
  );
});
