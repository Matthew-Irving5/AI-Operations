import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { approvalPreviewRows } from '../../apps/web/app/(app)/approvals/approval-preview';

test('approval form keyboard focus identifies each synthetic subject', async ({ page }) => {
  // Render outside Playwright's JSX transform so React receives normal elements.
  const script = `
    const r = require('node:module').createRequire(process.cwd() + '/apps/web/package.json');
    global.React = r('react');
    const Form = require('./apps/web/app/(app)/approvals/decision-form.tsx').ApprovalDecisionForm;
    const rows = require('./apps/web/app/(app)/approvals/approval-preview.ts').approvalPreviewRows;
    const render = r('react-dom/server').renderToStaticMarkup;
    process.stdout.write(rows.map(row => render(React.createElement(Form, {
      approvalId: row.id, title: row.actions.title, previewOnly: true
    }))).join(''));
  `;
  const markup = execFileSync(process.execPath, ['--import', 'tsx', '-e', script], {
    encoding: 'utf8',
  });
  await page.setContent(markup);
  for (const row of approvalPreviewRows) {
    await page.keyboard.press('Tab');
    await expect(
      page
        .getByRole('textbox', { name: 'Decision note (optional)' })
        .nth(approvalPreviewRows.indexOf(row)),
    ).toBeFocused();
    for (const action of ['Approve', 'Reject']) {
      await page.keyboard.press('Tab');
      await expect(
        page.getByRole('button', { name: `${action} ${row.actions.title}`, exact: true }),
      ).toBeFocused();
    }
  }
});
