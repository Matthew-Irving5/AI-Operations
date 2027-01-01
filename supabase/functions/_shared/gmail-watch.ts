import { z } from "npm:zod@4.6.6";
import { shouldRecoverGmailHistoryCursor } from "./google-sync.ts";

const historyId = z.string().regex(/^[1-9][0-9]{0,19}$/);
const message = z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{1,255}$/) });
const history = z.object({
  historyId,
  history: z.array(
    z.object({
      id: historyId,
      messagesAdded: z.array(z.object({ message })).default([]),
    }),
  ).max(50).default([]),
  nextPageToken: z.string().min(1).optional(),
});
const list = z.object({
  messages: z.array(message).max(50).default([]),
  nextPageToken: z.string().min(1).optional(),
});
const profile = z.object({ historyId, emailAddress: z.string().email() });
const watch = z.object({
  historyId,
  expiration: z.string().regex(/^[0-9]{13}$/),
});
type Accepted = {
  manager?: string;
  gmailMessageId: string;
  gmailThreadId: string;
  rfcMessageId: string;
  body: string;
  receivedAt: string;
};
export type HistoryInput = {
  cursor: string | null;
  expiresAt: string | null;
  mailbox: string;
  now: number;
  signal?: string;
  request: (path: string) => Promise<Response>;
  verify: (raw: unknown, profileEmail: string) => Accepted | null;
  commit: (
    next: string,
    expiry: string,
    messages: Accepted[],
  ) => Promise<number>;
};

class Recoverable extends Error {}
async function responseBody(response: Response) {
  if (!response.ok) {
    throw new Recoverable(response.status === 429 ? "quota" : "provider");
  }
  return await response.json();
}

// Push history IDs are hints only. The final list response is authoritative.
export async function reconcileMailbox(input: HistoryInput) {
  const { cursor, signal, request, now } = input;
  try {
    if (cursor) historyId.parse(cursor);
    if (signal && cursor && BigInt(historyId.parse(signal)) <= BigInt(cursor)) {
      return { state: "duplicate", inserted: 0 } as const;
    }
    const account = profile.parse(await responseBody(await request("profile")));
    if (account.emailAddress.toLowerCase() !== input.mailbox.toLowerCase()) {
      throw new Recoverable("mailbox_identity");
    }
    let expiry = input.expiresAt;
    if (!expiry || !(Date.parse(expiry) > now + 6 * 86400000)) {
      const renewed = watch.parse(await responseBody(await request("watch")));
      if (Number(renewed.expiration) <= now) {
        throw new Recoverable("watch_expired");
      }
      expiry = new Date(Number(renewed.expiration)).toISOString();
    }
    let next = account.historyId;
    const ids = new Set<string>();
    let recovered = false;
    if (cursor) {
      let token = "";
      for (let page = 0; page < 3; page++) {
        const params = new URLSearchParams({
          startHistoryId: cursor,
          historyTypes: "messageAdded",
          maxResults: "15",
          labelId: "INBOX",
        });
        if (token) params.set("pageToken", token);
        const response = await request("history?" + params);
        if (shouldRecoverGmailHistoryCursor(response.status, recovered)) {
          recovered = true;
          ids.clear();
          const recent = list.parse(
            await responseBody(
              await request(
                "messages?labelIds=INBOX&maxResults=50&q=newer_than%3A7d",
              ),
            ),
          );
          if (recent.nextPageToken) {
            throw new Recoverable("recovery_window_full");
          }
          for (const item of recent.messages) ids.add(item.id);
          next = account.historyId;
          break;
        }
        const batch = history.parse(await responseBody(response));
        for (const row of batch.history) {
          for (const added of row.messagesAdded) ids.add(added.message.id);
        }
        if (ids.size > 50) throw new Recoverable("history_window_full");
        if (!batch.nextPageToken) {
          next = batch.historyId;
          break;
        }
        const last = batch.history.at(-1);
        if (!last || BigInt(last.id) <= BigInt(cursor)) {
          throw new Recoverable("history_not_advancing");
        }
        next = last.id;
        token = batch.nextPageToken;
      }
    }
    if (cursor && BigInt(next) < BigInt(cursor)) {
      throw new Recoverable("history_regression");
    }
    const accepted: Accepted[] = [];
    for (const id of ids) {
      const full = await request("messages/" + id + "?format=full");
      if (full.status === 404) continue;
      const parsed = input.verify(
        await responseBody(full),
        account.emailAddress,
      );
      if (!parsed) continue;
      if (parsed.gmailMessageId !== id) {
        throw new Recoverable("message_identity");
      }
      accepted.push(parsed);
    }
    const inserted = await input.commit(next, expiry, accepted);
    return { state: recovered ? "recovered" : "committed", inserted } as const;
  } catch (error) {
    return {
      state: "degraded",
      reason: error instanceof Recoverable
        ? error.message
        : "history_unavailable",
      retryAfterSeconds: 300,
    } as const;
  }
}
