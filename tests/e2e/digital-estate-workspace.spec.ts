import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '@playwright/test';
import { signInLocalTestUser } from './local-auth';

test('digital estate distinguishes filtered history and links safe recovery', async ({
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
  await page.goto('/digital-estate?qa=scan');
  await expect(page.getByText('Synthetic laptop')).toBeVisible();
  const offline = page.getByText('Offline', { exact: true });
  expect(
    await offline.evaluate(
      (el) => getComputedStyle(el).color === getComputedStyle(el.parentElement!).color,
    ),
  ).toBe(true);
  await expect(page.locator('main form')).toHaveCount(0);
  await expect(page.getByText(/2 extra copies/)).toBeVisible();
  for (const width of [1366, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    await page.screenshot({ path: info.outputPath('estate-' + width + '.png'), fullPage: true });
  }
  const link = page.getByRole('link', { name: 'How to restore safely' });
  await link.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#restore')).toBeFocused();
  const a11y = await new AxeBuilder({ page })
    .include('main')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  expect(errors).toEqual([]);
  expect(a11y.violations.map((v) => v.id)).toEqual([]);
  await page.goto('/digital-estate?qa=scan&history=filtered');
  await expect(page.getByText(/No recent scans to show/)).toBeVisible();
  await expect(page.getByText('No scan has been requested.')).toHaveCount(0);
});
