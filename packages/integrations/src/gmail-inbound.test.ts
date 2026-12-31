import { describe, expect, it, vi } from 'vitest';
import { GOOGLE_ACCOUNT_EMAILS as accounts } from '../../../supabase/functions/_shared/google-account-config.ts';
import { parseGmailInbound } from './gmail-inbound';
import {
  plainGmailFixture,
  multipartGmailFixture,
  withFixtureSender,
  type GmailFullFixture,
} from './gmail-inbound-fixtures';
const mailbox = accounts.ai_operations_mailbox.staging;
const account = {
  environment: 'staging',
  origin: 'https://ai-operations-staging.ai-operations.workers.dev',
  role: 'ai_operations_mailbox_staging',
  oauthEmail: mailbox,
  profileEmail: mailbox,
};
const owner = accounts.personal_data_source;
function delivery(fixture: GmailFullFixture = plainGmailFixture) {
  const mail = structuredClone(fixture);
  const headers = mail.payload.headers!;
  for (const h of headers) {
    if (h.name === 'From') h.value = 'Owner <' + owner.toUpperCase() + '>';
    if (h.name === 'To') h.value = mailbox;
  }
  headers.push({
    name: 'Authentication-Results',
    value: 'mx.google.com; dmarc=pass (p=NONE) header.from=' + owner.split('@')[1],
  });
  return mail;
}
describe('verified inbound messages', () => {
  it('uses the verified account and provider IDs, never commands in quoted text or signatures', () => {
    const mail = delivery();
    expect(parseGmailInbound(account, mail)).toEqual({
      ok: true,
      body: 'Please review the plan.',
      authority: 'verified_user',
      channel: 'gmail',
      gmailMessageId: mail.id,
      gmailThreadId: mail.threadId,
      rfcMessageId: '<fixture-1@example.invalid>',
      receivedAt: new Date(Number(mail.internalDate)).toISOString(),
    });
  });
  it('extracts visible HTML without scripts, quoted replies, signatures or attachments', () => {
    expect(parseGmailInbound(account, delivery(multipartGmailFixture))).toMatchObject({
      ok: true,
      body: 'Review the plan.',
    });
  });
  it('never routes untrusted account or sender data', () => {
    const enqueue = vi.fn();
    const check = (identity: unknown, msg: unknown) => {
      const result = parseGmailInbound(identity, msg);
      if (result.ok) enqueue(result.body);
      expect(result.ok).toBe(false);
    };
    for (const change of [
      { role: 'personal_data_source' },
      { role: 'ai_operations_mailbox' },
      { profileEmail: owner },
      { oauthEmail: owner },
      { environment: 'production' },
    ])
      check({ ...account, ...change }, delivery());
    for (const label of ['SENT', 'SPAM', 'TRASH', 'DRAFT'])
      check(account, { ...delivery(), labelIds: [label] });
    for (const name of [
      'From',
      'Sender',
      'Return-Path',
      'X-Original-From',
      'Resent-From',
      'Reply-To',
      'Auto-Submitted',
      'Authentication-Results',
    ]) {
      const mail = delivery();
      mail.payload.headers!.push({ name, value: owner });
      check(account, mail);
    }
    const spoof = delivery();
    spoof.payload.headers![0]!.value =
      withFixtureSender('spoof@example.invalid').payload.headers![0]!.value;
    check(account, spoof);
    for (const value of [
      'mx.google.com; dmarc=fail header.from=gmail.com',
      'mx.google.com; dmarc=pass header.from=example.invalid',
      'untrusted; dmarc=pass header.from=gmail.com',
      'mx.google.com; dmarc=pass ( header.from=gmail.com ) header.from=example.invalid',
      'mx.google.com; dmarc=pass header.from=gmail.com header.from=example.invalid',
    ]) {
      const mail = delivery();
      mail.payload.headers!.at(-1)!.value = value;
      check(account, mail);
    }
    expect(enqueue).not.toHaveBeenCalled();
  });
  it('rejects malformed, ambiguous and quote-only MIME without returning content', () => {
    for (const body of [
      { data: '!!' },
      { data: 'eA', size: 42 },
      { data: '_w' },
      { data: 'PiBvbGQ' },
    ]) {
      const mail = delivery();
      mail.payload.body = body;
      const result = parseGmailInbound(account, mail);
      expect(result.ok).toBe(false);
      expect(result).not.toHaveProperty('body');
    }
    const mail = delivery(multipartGmailFixture);
    mail.payload.parts!.push(mail.payload.parts![0]!);
    expect(parseGmailInbound(account, mail).ok).toBe(false);
  });
});
