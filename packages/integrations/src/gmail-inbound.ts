import { Buffer } from 'node:buffer';
import { parseFragment, type DefaultTreeAdapterMap } from 'parse5';
import { z } from 'zod';
import {
  googleAccountConfig,
  isGoogleRoleAvailableInEnvironment,
} from '../../../supabase/functions/_shared/google-account-config.ts';

const connection = z.object({
  environment: z.enum(['staging', 'production']),
  origin: z.string().url(),
  role: z.enum(['ai_operations_mailbox', 'ai_operations_mailbox_staging']),
  oauthEmail: z.string().email(),
  profileEmail: z.string().email(),
});
const token = z.string().regex(/^[\w-]{1,255}$/);
const envelope = z.object({
  id: token,
  threadId: token,
  internalDate: z.string().regex(/^\d{1,15}$/),
  labelIds: z.array(z.string().max(100)).max(500),
  payload: z.unknown(),
});
const header = z.object({
  name: z.string().regex(/^[a-z0-9-]{1,100}$/i),
  value: z.string().max(8192),
});
const part = z.object({
  mimeType: z.string().max(128),
  filename: z.string().optional(),
  headers: z.array(header).max(300).default([]),
  body: z
    .object({
      data: z.string().max(400000).optional(),
      size: z.number().int().nonnegative().optional(),
      attachmentId: z.string().optional(),
    })
    .optional(),
  parts: z.array(z.unknown()).max(100).optional(),
});

function htmlText(html: string) {
  const chunks: string[] = [];
  let ended = false;
  function visit(node: DefaultTreeAdapterMap['childNode'], depth: number) {
    if (depth > 64) throw Error('html_depth');
    if (ended) return;
    if (node.nodeName === '#text' && 'value' in node) {
      chunks.push(node.value);
      return;
    }
    if (!('tagName' in node)) return;
    const tag = node.tagName;
    if (
      [
        'script',
        'style',
        'head',
        'template',
        'object',
        'iframe',
        'svg',
        'noscript',
        'form',
      ].includes(tag)
    )
      return;
    if (
      tag === 'blockquote' ||
      node.attrs.some(
        (a) =>
          ['class', 'id'].includes(a.name) &&
          /(gmail_quote|gmail_signature|yahoo_quoted|moz-cite-prefix|divrplyfwdmsg)/i.test(a.value),
      )
    ) {
      ended = true;
      return;
    }
    if (
      node.attrs.some(
        (a) =>
          ['hidden', 'style', 'aria-hidden'].includes(a.name) &&
          (a.name === 'hidden' ||
            a.value === 'true' ||
            /(display\s*:\s*none|visibility\s*:\s*hidden)/i.test(a.value)),
      )
    )
      return;
    const block = ['p', 'div', 'br', 'li', 'tr', 'hr', 'section'].includes(tag);
    if (block) chunks.push('\n');
    for (const child of node.childNodes) visit(child, depth + 1);
    if (block) chunks.push('\n');
  }
  for (const child of parseFragment(html).childNodes) visit(child, 0);
  return chunks.join('');
}

function authoredText(payload: unknown) {
  let count = 0,
    total = 0;
  const plain: string[] = [],
    html: string[] = [];
  function walk(value: unknown, depth: number) {
    if (depth > 10 || ++count > 100) throw Error('mime_limit');
    const p = part.parse(value);
    if (
      p.filename ||
      p.body?.attachmentId ||
      p.headers.some(
        (h) => h.name.toLowerCase() === 'content-disposition' && /^\s*attachment\b/i.test(h.value),
      )
    )
      return;
    const mime = p.mimeType.toLowerCase();
    if (mime.startsWith('multipart/')) {
      if (!p.parts?.length || p.body?.data) throw Error('multipart');
      for (const item of p.parts) walk(item, depth + 1);
      return;
    }
    if (p.parts?.length) throw Error('leaf');
    if (mime !== 'text/plain' && mime !== 'text/html') return;
    const data = p.body?.data;
    if (!data || !/^[a-zA-Z0-9_-]+={0,2}$/.test(data)) throw Error('mime_data');
    const bytes = Buffer.from(data, 'base64url');
    total += bytes.length;
    if (
      total > 256000 ||
      bytes.toString('base64url') !== data.replace(/=+$/, '') ||
      (p.body?.size !== undefined && p.body.size !== bytes.length)
    )
      throw Error('mime_size');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (text.includes('\0')) throw Error('mime_text');
    (mime === 'text/plain' ? plain : html).push(text);
  }
  walk(payload, 0);
  if (plain.length > 1 || html.length > 1) throw Error('ambiguous_parts');
  const text = plain[0] ?? htmlText(html[0] ?? '');
  const fresh: string[] = [];
  for (const line of text.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n')) {
    if (
      /^(?:>|--\s*$|on .{1,500} wrote:|[- ]*(?:forwarded message|original message)|begin forwarded message:|from:\s|sent from my )/i.test(
        line.trimStart(),
      )
    )
      break;
    fresh.push(line);
  }
  return fresh.join('\n').trim();
}

/** The connection and provider profile must come from the server's OAuth lookup, never the message. */
export function parseGmailInbound(account: unknown, message: unknown) {
  const reject = (reason: string) => ({ ok: false as const, reason });
  const identity = connection.safeParse(account);
  if (!identity.success) return reject('mailbox');
  const { environment, origin, role, oauthEmail, profileEmail } = identity.data;
  const config = googleAccountConfig(environment, origin);
  if (
    !config ||
    !isGoogleRoleAvailableInEnvironment(role, environment) ||
    oauthEmail.toLowerCase() !== config.accounts[role] ||
    profileEmail.toLowerCase() !== config.accounts[role]
  )
    return reject('mailbox');
  try {
    const mail = envelope.parse(message);
    if (mail.labelIds.some((label) => ['SPAM', 'TRASH', 'SENT', 'DRAFT'].includes(label)))
      return reject('label');
    const { headers } = part.parse(mail.payload);
    const values = (name: string) =>
      headers.filter((h) => h.name.toLowerCase() === name).map((h) => h.value.trim());
    const single = (name: string) => {
      const entries = values(name);
      return entries.length === 1 ? entries[0] : undefined;
    };
    const sender = single('from')?.toLowerCase();
    const owner = config.accounts.personal_data_source.toLowerCase();
    const address = sender?.match(/^[^<>,;:@\r\n]*<([^<>\s]+)>$/)?.[1] ?? sender;
    if (
      address !== owner ||
      headers.some((h) =>
        /^(sender|x-original-from|x-google-original-from|resent-.*|reply-to|auto-submitted|x-auto-response-suppress|x-ai-operations-.*)$/i.test(
          h.name,
        ),
      )
    )
      return reject('sender');
    const returnPaths = values('return-path');
    if (
      returnPaths.length &&
      (returnPaths.length !== 1 || returnPaths[0]?.toLowerCase() !== '<' + owner + '>')
    )
      return reject('sender');
    const auth = single('authentication-results')
      ?.toLowerCase()
      .replace(/\([^()]*\)/g, ' ')
      .split(';')
      .map((v) => v.trim());
    if (
      auth?.[0] !== 'mx.google.com' ||
      auth.filter((x) => x.startsWith('dmarc=')).length !== 1 ||
      !auth.some(
        (x) =>
          x.startsWith('dmarc=pass ') &&
          x.split(/\s+/).filter((field) => field.startsWith('header.from=')).length === 1 &&
          x.split(/\s+/).includes('header.from=' + owner.split('@')[1]),
      )
    )
      return reject('authentication');
    const rfcId = single('message-id');
    if (!rfcId || rfcId.length > 255 || !/^<[^<>\s@]+@[^<>\s@]+>$/.test(rfcId))
      return reject('message_id');
    const body = authoredText(mail.payload);
    if (!body) return reject('empty');
    return {
      ok: true as const,
      authority: 'verified_user' as const,
      channel: 'gmail' as const,
      body,
      gmailMessageId: mail.id,
      gmailThreadId: mail.threadId,
      rfcMessageId: rfcId,
      receivedAt: new Date(Number(mail.internalDate)).toISOString(),
    };
  } catch {
    return reject('malformed');
  }
}
