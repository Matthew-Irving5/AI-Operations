import { Buffer } from 'node:buffer';
import { z } from 'zod';

const messageId = z
  .string()
  .max(255)
  .regex(/^<[^<>\s@]+@[^<>\s@]+>$/);
const replySchema = z.strictObject({
  threadId: z.string().regex(/^[a-zA-Z0-9_-]{1,255}$/),
  inReplyTo: messageId,
  references: z.array(messageId),
});
const sourcesSchema = z.strictObject({
  conversationId: z.uuid().optional(),
  reportId: z.uuid().optional(),
  actionId: z.uuid().optional(),
  runId: z.uuid().optional(),
});

const contextSchema = sourcesSchema.extend({
  replyMessageId: z.uuid().optional(),
  reply: replySchema.optional(),
});

export function notificationDeliveryContext(value: unknown) {
  const result = contextSchema.safeParse(value);
  if (!result.success) throw new Error('notification_context_invalid');
  const { replyMessageId, reply, ...sources } = result.data;
  if (Boolean(reply) !== Boolean(replyMessageId) || (reply && !sources.conversationId))
    throw new Error('notification_context_invalid');
  return reply ? { sources, reply } : { sources };
}
export const notificationRecipient = 'matthewirving99@gmail.com';
export type GmailMessage = Readonly<{
  to: string;
  subject: string;
  /** Legacy summaries are treated as untrusted text, never raw markup. */
  html?: string;
  body?: string;
  reply?: z.infer<typeof replySchema>;
  sources?: z.infer<typeof sourcesSchema>;
  dedupeKey: string;
}>;
export interface GmailNotifier {
  send(message: GmailMessage): Promise<{ messageId: string }>;
}
function validateMessage(message: GmailMessage) {
  if (message.to.trim().toLowerCase() !== notificationRecipient)
    throw new Error('notification_recipient_forbidden');
  if (
    !message.subject.startsWith('[AI Operations]') ||
    /[\r\n]/.test(message.subject) ||
    message.subject.length > 200
  )
    throw new Error('notification_subject_invalid');
  const body = message.body ?? message.html;
  if (!body?.trim() || (message.body !== undefined && message.html !== undefined))
    throw new Error('notification_body_invalid');
  if (message.sources !== undefined && !sourcesSchema.safeParse(message.sources).success)
    throw new Error('notification_sources_invalid');
  if (message.reply !== undefined && !replySchema.safeParse(message.reply).success)
    throw new Error('notification_reply_invalid');
  if (
    /\bbearer\s+\S+|(?:access_token|refresh_token|id_token|api_key)\s*[:=]|\bya29\./i.test(
      [message.subject, body, message.reply?.inReplyTo, ...(message.reply?.references ?? [])].join(
        ' ',
      ),
    )
  )
    throw new Error('notification_sensitive_content');
  return body;
}

function mimePart(type: string, value: string) {
  const encoded =
    Buffer.from(value)
      .toString('base64')
      .match(/.{1,76}/g) ?? [];
  return [
    '--aiops_alternative',
    'Content-Type: ' + type + '; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    ...encoded,
  ];
}

export function renderGmailRequest(message: GmailMessage) {
  const body = validateMessage(message);
  const escaped = body
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
  const reply = message.reply;
  const headers = reply
    ? [
        'In-Reply-To: ' + reply.inReplyTo,
        'References: ' + [...new Set([...reply.references, reply.inReplyTo])].join('\r\n '),
      ]
    : [];
  const raw = encodeBase64Url(
    [
      'To: ' + notificationRecipient,
      'Subject: ' + message.subject,
      ...headers,
      'MIME-Version: 1.0',
      'Content-Type: multipart/alternative; boundary="aiops_alternative"',
      '',
      ...mimePart('text/plain', body),
      ...mimePart('text/html', '<p>' + escaped.replace(/\r\n?|\n/g, '<br>') + '</p>'),
      '--aiops_alternative--',
      '',
    ].join('\r\n'),
  );
  return reply ? { raw, threadId: reply.threadId } : { raw };
}
function encodeBase64Url(value: string) {
  return Buffer.from(value).toString('base64url');
}
export class GmailApiNotifier implements GmailNotifier {
  constructor(
    private readonly accessToken: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    if (!accessToken) throw new Error('gmail_access_token_missing');
  }
  async send(message: GmailMessage): Promise<{ messageId: string; threadId: string }> {
    const request = renderGmailRequest(message);
    if (
      [
        message.body,
        message.html,
        message.subject,
        message.reply?.threadId,
        message.reply?.inReplyTo,
        ...(message.reply?.references ?? []),
      ].some((value) => value?.includes(this.accessToken))
    )
      throw new Error('notification_sensitive_content');
    const response = await this.fetcher(
      'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(request),
      },
    );
    if (!response.ok) throw new Error(`gmail_send_${response.status}`);
    const providerId = z.string().regex(/^[A-Za-z0-9_-]{1,255}$/);
    const result = z
      .object({ id: providerId, threadId: providerId })
      .safeParse(await response.json());
    if (!result.success) throw new Error('gmail_message_id_missing');
    return { messageId: result.data.id, threadId: result.data.threadId };
  }
}
export class MockGmailNotifier implements GmailNotifier {
  readonly sent: GmailMessage[] = [];
  async send(message: GmailMessage): Promise<{ messageId: string }> {
    validateMessage(message);
    if (this.sent.some((item) => item.dedupeKey === message.dedupeKey))
      return { messageId: `deduplicated:${message.dedupeKey}` };
    this.sent.push(message);
    return { messageId: `mock-${this.sent.length}` };
  }
}
