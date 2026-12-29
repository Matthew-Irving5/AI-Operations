import { expect, test } from '@playwright/test';
import { signInLocalTestUser } from './local-auth';

test('history keeps selection and unread counts across pages, refresh and search', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(150000);
  await signInLocalTestUser(page, baseURL);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/conversations');
  const list = page.getByRole('navigation', { name: 'Conversation list' });
  const first = list.getByRole('link', { name: /QA conversation 01/ });
  await expect(first).toContainText('1 unread');
  await expect(first).toContainText('Web chat');
  await expect(list.getByRole('link', { name: /QA conversation 02/ })).toContainText('Gmail');
  await first.focus();
  await page.keyboard.press('Enter');
  const selected = page.getByRole('region', { name: 'Selected conversation' });
  await expect(selected).toContainText('QA conversation 01');
  await page.reload();
  await expect(first).toContainText('1 unread');
  await page.getByRole('link', { name: 'Next page' }).click();
  await expect(list).toContainText('QA conversation 32');
  await expect(first).toHaveCount(0);
  await expect(selected).toContainText('QA conversation 01');
  await page.goBack();
  await expect(first).toContainText('1 unread');
  const search = page.getByLabel('Search conversations');
  await search.fill('QA conversation 32');
  await search.press('Enter');
  await expect(list).toContainText('QA conversation 32');
  await expect(first).toHaveCount(0);
  await page.reload();
  await expect(search).toHaveValue('QA conversation 32');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('link', { name: 'Clear search' }).click();
  await expect(first).toContainText('1 unread');
});
