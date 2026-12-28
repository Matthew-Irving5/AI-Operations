import { expect, it } from 'vitest';
import {
  GmailApiNotifier,
  notificationDeliveryContext,
  MockGmailNotifier,
  notificationRecipient,
  renderGmailRequest,
} from './gmail';

it('records a Gmail message ID and deduplicates the notification', async () => {
  const notifier = new MockGmailNotifier();
  const message = {
    to: notificationRecipient,
    subject: '[AI Operations] Synthetic report',
    html: '<p>safe summary</p>',
    dedupeKey: 'synthetic-report-2026-08-03',
  };
  await expect(notifier.send(message)).resolves.toEqual({ messageId: 'mock-1' });
  await expect(notifier.send(message)).resolves.toEqual({
    messageId: 'deduplicated:synthetic-report-2026-08-03',
  });
});

it('uses the Gmail send endpoint with the fixed recipient', async () => {
  let request = '';
  const notifier = new GmailApiNotifier('synthetic-token', async (input, init) => {
    request = `${String(input)}\n${String(init?.body)}`;
    return new Response(JSON.stringify({ id: 'gmail-synthetic', threadId: 'thread1' }), {
      headers: { 'content-type': 'application/json' },
    });
  });
  await expect(
    notifier.send({
      to: notificationRecipient,
      subject: '[AI Operations] Synthetic report',
      html: '<p>safe summary</p>',
      dedupeKey: 'gmail-api-synthetic',
    }),
  ).resolves.toEqual({ messageId: 'gmail-synthetic', threadId: 'thread1' });
  expect(request).toContain('gmail.googleapis.com/gmail/v1/users/me/messages/send');
});

it('rejects delivery to the communication mailbox or another recipient', async () => {
  const notifier = new MockGmailNotifier();
  await expect(
    notifier.send({
      to: 'matthew.irving.ai@gmail.com',
      subject: '[AI Operations] Synthetic report',
      html: '<p>safe summary</p>',
      dedupeKey: 'forbidden-recipient',
    }),
  ).rejects.toThrow('notification_recipient_forbidden');
});

const intent = {
  to: notificationRecipient,
  subject: '[AI Operations] Follow-up',
  body: 'Cost £5\n<img src=x onerror=bad>&' + 'long'.repeat(2000),
  dedupeKey: 'synthetic-notification',
  sources: { runId: '11111111-1111-4111-8111-111111111111' },
};
const reply = {
  threadId: 'thread-42',
  inReplyTo: '<parent@example.test>',
  references: ['<root@example.test>'],
};

it('renders readable alternatives without copying source metadata or executing markup', () => {
  const request = renderGmailRequest(intent);
  expect(request).not.toHaveProperty('threadId');
  const mime = Buffer.from(request.raw, 'base64url').toString();
  expect(mime).not.toContain('In-Reply-To:');
  expect(mime).not.toContain(intent.sources.runId);
  const parts = mime
    .split('--aiops_alternative')
    .slice(1, 3)
    .map((part) => Buffer.from(part.split('\r\n\r\n')[1] ?? '', 'base64').toString());
  expect(parts[0]).toBe(intent.body);
  expect(parts[1]).toContain('Cost £5<br>&lt;img src=x onerror=bad&gt;&amp;');
  expect(parts[1]).not.toContain('<img');
  for (const part of parts) expect(part).not.toContain(intent.sources.runId);
  expect(Math.max(...mime.split('\r\n').map((line) => line.length))).toBeLessThan(998);
});

it('sends both Gmail and RFC reply identifiers to the synthetic transport', async () => {
  const sender = new GmailApiNotifier('synthetic-token', async (_, init) => {
    const payload = JSON.parse(String(init?.body));
    expect(Object.keys(payload).sort()).toEqual(['raw', 'threadId']);
    expect(payload.threadId).toBe(reply.threadId);
    const mime = Buffer.from(payload.raw, 'base64url').toString();
    expect(mime).toContain('In-Reply-To: <parent@example.test>\r\n');
    expect(mime).toContain('References: <root@example.test>\r\n <parent@example.test>');
    return Response.json({ id: 'sent', threadId: reply.threadId });
  });
  await expect(sender.send({ ...intent, reply })).resolves.toEqual({
    messageId: 'sent',
    threadId: reply.threadId,
  });
});

it('rejects forged headers and credentials before delivery', () => {
  for (const patch of [
    { subject: intent.subject + '\r\nBcc: other@example.test' },
    { reply: { ...reply, inReplyTo: '<a@b>\nBcc: x' } },
    { body: 'Bearer synthetic' },
    { body: '?access_token=synthetic' },
  ]) {
    expect(() => renderGmailRequest({ ...intent, ...patch })).toThrow();
  }
});

it('blocks the actual transport credential even without a token prefix', async () => {
  const sender = new GmailApiNotifier('synthetic-secret', () =>
    Promise.reject(new Error('unexpected send')),
  );
  await expect(sender.send({ ...intent, body: 'quoted synthetic-secret' })).rejects.toThrow(
    'notification_sensitive_content',
  );
});

it('keeps delivery source keys internal and pairs replies with a parent', () => {
  const conversationId = '11111111-1111-4111-8111-111111111111';
  const replyMessageId = '22222222-2222-4222-8222-222222222222';
  const reply = { threadId: 'thread1', inReplyTo: '<parent@example.test>', references: [] };
  expect(notificationDeliveryContext({ conversationId })).toEqual({ sources: { conversationId } });
  const context = notificationDeliveryContext({ conversationId, replyMessageId, reply });
  expect(context).toEqual({ sources: { conversationId }, reply });
  const request = renderGmailRequest({
    ...context,
    to: notificationRecipient,
    subject: '[AI Operations] Reply',
    body: 'Synthetic',
    dedupeKey: 'reply',
  });
  expect(request.threadId).toBe('thread1');
  const mime = Buffer.from(request.raw, 'base64url').toString();
  expect(mime).toContain('In-Reply-To: <parent@example.test>');
  expect(mime).not.toContain(conversationId);
  expect(mime).not.toContain(replyMessageId);
  for (const invalid of [
    { conversationId, reply },
    { conversationId, replyMessageId },
    { reply, replyMessageId },
    { threadId: 'fake' },
    { conversationId, replyMessageId, reply: { ...reply, threadId: 'bad\nheader' } },
  ])
    expect(() => notificationDeliveryContext(invalid)).toThrow('notification_context_invalid');
});

it('treats an incomplete provider acknowledgement as unconfirmed', async () => {
  const sender = new GmailApiNotifier('synthetic-token', async () =>
    Response.json({ id: 'only-message' }),
  );
  await expect(sender.send(intent)).rejects.toThrow('gmail_message_id_missing');
});
