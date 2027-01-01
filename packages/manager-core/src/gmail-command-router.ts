import { managerCodeSchema, type ManagerCode } from '@ai-operations/contracts';
import { z } from 'zod';

const verified = z.object({
  ok: z.literal(true),
  channel: z.literal('gmail'),
  authority: z.literal('verified_user'),
  body: z.string().trim().min(1),
  gmailMessageId: z.string().regex(/^[A-Za-z0-9_-]{1,255}$/),
});
const envelope = z.object({
  payload: z.object({
    headers: z.array(z.object({ name: z.string(), value: z.string() })).max(300),
  }),
});
const aliases = new Map<string, ManagerCode>([
  ['finance', 'finance'],
  ['health', 'health'],
  ['travel', 'travel'],
  ['career', 'career'],
  ['digital', 'digital_estate'],
  ['systems', 'systems'],
  ['procurement', 'procurement'],
]);

/** Call only with the verified AI-103 result. Header hints cannot override a stored thread owner. */
export function routeGmailCommand(
  parsed: unknown,
  raw: unknown,
  mailbox: string,
  currentManager?: ManagerCode,
) {
  const message = verified.safeParse(parsed);
  if (!message.success) return null;
  const owner = currentManager === undefined ? undefined : managerCodeSchema.parse(currentManager);
  const [local, domain] = z.email().parse(mailbox).toLowerCase().split('@');
  const recipients = envelope
    .parse(raw)
    .payload.headers.filter((h) => h.name.toLowerCase() === 'to');
  const address = recipients.length === 1 ? recipients[0]!.value.trim().toLowerCase() : '';
  const candidate = address.match(/^[^<>@,;:]*<([^<>@,; ]+@[^<>@,; ]+)>$/)?.[1] ?? address;
  const target =
    candidate.startsWith(local + '+') && candidate.endsWith('@' + domain)
      ? aliases.get(candidate.slice(local!.length + 1, -domain!.length - 1))
      : undefined;
  return {
    manager: owner ?? target ?? 'personal',
    key: 'gmail:' + message.data.gmailMessageId,
    body: message.data.body,
  };
}
