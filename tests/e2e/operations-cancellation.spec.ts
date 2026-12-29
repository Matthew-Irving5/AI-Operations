import { expect, test } from '@playwright/test';
import { signInLocalTestUser } from './local-auth';

test('held run detail starts paused and confirms a cancellation once', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90000);
  await signInLocalTestUser(page, baseURL);
  const id = '29122026-0152-4000-8000-000000000001';
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/operations?run=' + id);
  await expect(page.getByRole('checkbox', { name: /Follow live/ })).not.toBeChecked();
  await expect(page.getByText(/Held away from workers/)).toBeVisible();
  const button = page.getByRole('button', {
    name: 'Cancel run systems-daily-cost-capacity (' + id + ')',
  });
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText(/Job cancelled · Run cancelled/)).toBeVisible();
  await page.reload();
  await expect(button).toHaveCount(0);
  await expect(page.getByText(/Job cancelled · Run cancelled/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});
