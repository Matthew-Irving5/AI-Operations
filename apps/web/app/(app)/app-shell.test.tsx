import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { AppShell } from './app-shell';

vi.mock('next/navigation', () => ({
  usePathname: () => '/overview',
  useRouter: () => ({ push: vi.fn() }),
}));

it('offers a keyboard skip link before navigation with a focusable main target', () => {
  vi.stubGlobal('React', React);
  try {
    const html = renderToStaticMarkup(
      <AppShell>
        <button>Page action</button>
      </AppShell>,
    );
    expect(html).toMatch(/^<div[^>]*><a[^>]*href="#app-main"[^>]*>Skip to main content<\/a><nav/);
    expect(html).toMatch(/<main[^>]*id="app-main"[^>]*tabindex="-1"/i);
  } finally {
    vi.unstubAllGlobals();
  }
});
