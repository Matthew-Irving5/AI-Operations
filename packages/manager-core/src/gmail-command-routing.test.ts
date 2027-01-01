import { expect, it } from 'vitest';
import { routeGmailCommand } from './gmail-command-router';
import { parseGmailInbound } from '../../integrations/src/gmail-inbound';
import { plainGmailFixture } from '../../integrations/src/gmail-inbound-fixtures';
import { GOOGLE_ACCOUNT_EMAILS as accounts } from '../../../supabase/functions/_shared/google-account-config.ts';
const mailbox = accounts.ai_operations_mailbox.staging;
const owner = accounts.personal_data_source;
const account = {
  environment: 'staging',
  origin: 'https://ai-operations-staging.ai-operations.workers.dev',
  role: 'ai_operations_mailbox_staging',
  oauthEmail: mailbox,
  profileEmail: mailbox,
};
function fixture(to: string, sender: string = owner) {
  const mail = structuredClone(plainGmailFixture);
  const headers = mail.payload.headers!;
  for (const h of headers) {
    if (h.name === 'From') h.value = sender;
    if (h.name === 'To') h.value = to;
  }
  headers.push({
    name: 'Authentication-Results',
    value: 'mx.google.com; dmarc=pass (p=NONE) header.from=' + owner.split('@')[1],
  });
  return { mail, parsed: parseGmailInbound(account, mail) };
}
it('uses the dedicated specialist alias only on a new thread and keeps only authored content', () => {
  const { mail, parsed } = fixture(mailbox.replace('@', '+digital@'));
  const route = routeGmailCommand(parsed, mail, mailbox);
  expect(route).toEqual({
    manager: 'digital_estate',
    key: 'gmail:' + mail.id,
    body: 'Please review the plan.',
  });
  expect(routeGmailCommand(parsed, mail, mailbox, 'health')?.manager).toBe('health');
  expect(routeGmailCommand(parsed, mail, mailbox)).toEqual(route);
});
it('uses Planner for ambiguous or unrelated recipients and refuses untrusted mail', () => {
  const alias = mailbox.replace('@', '+finance@');
  for (const recipient of [alias + ', ' + mailbox, alias.replace('@', '@other.'), mailbox]) {
    const { mail, parsed } = fixture(recipient);
    expect(routeGmailCommand(parsed, mail, mailbox)?.manager).toBe('personal');
  }
  const { mail, parsed } = fixture(alias, 'attacker@example.invalid');
  expect(routeGmailCommand(parsed, mail, mailbox)).toBeNull();
});
