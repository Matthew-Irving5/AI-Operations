import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '@playwright/test';
import { signInLocalTestUser } from './local-auth';

test('overview prioritises attention and keeps source links accessible', async ({
  page,
  baseURL,
}, info) => {
  test.setTimeout(90000);
  await signInLocalTestUser(page, baseURL);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.name));
  page.on('console', (entry) => {
    if (
      entry.type() === 'error' &&
      /hydration|did not match|cannot be a descendant/i.test(entry.text())
    )
      errors.push('render mismatch');
  });
  await page.goto('/overview');
  const attention = page.getByRole('region', { name: 'Needs attention' });
  await expect(attention).toBeVisible();
  await expect(attention.getByRole('status')).toHaveCount(0);
  await expect(attention).not.toContainText('Attention unavailable');
  await expect(attention).not.toContainText('Operations status unavailable');
  await expect(page.getByText('Synthetic platform health', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'System status' })).toBeVisible();
  for (const width of [1366, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    const start = await attention.boundingBox();
    const reports = await page.getByRole('heading', { name: 'Latest reports' }).boundingBox();
    expect(start!.y).toBeLessThan(reports!.y);
    await page.screenshot({ path: info.outputPath('overview-' + width + '.png'), fullPage: true });
  }
  const link = page.getByRole('link', { name: 'All reports', exact: true });
  await link.focus();
  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('link', { name: 'Synthetic platform health', exact: true }),
  ).toBeFocused();
  const a11y = await new AxeBuilder({ page })
    .include('main')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  expect(errors).toEqual([]);
  expect(a11y.violations.map((v) => v.id)).toEqual([]);
});
