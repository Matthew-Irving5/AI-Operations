import {
  GOOGLE_ACCOUNT_EMAILS,
  GOOGLE_ROLE_SCOPES,
  hasExactScopes,
} from "./google-account-config.ts";
import { z } from "npm:zod@4.6.6";

const session = z.object({
  role: z.literal("personal_data_source"),
  email: z.literal(GOOGLE_ACCOUNT_EMAILS.personal_data_source),
  scopes: z.array(z.string()),
  token: z.string().min(1),
  connected: z.literal(true),
  selected: z.array(z.string()),
});
const item = z.object({ id: z.string().min(1), etag: z.string().min(1) })
  .passthrough();
type Item = z.infer<typeof item>;
type Snapshot = { title: string; startsAt: string; endsAt: string } | {
  title: string;
  dueAt: string | null;
  completed: boolean;
} | null;
type PlannerAction = {
  operation: string;
  resourceId: string;
  requestId: string;
  timezone: "Europe/London";
  providerObjectId: string | null;
  before: Snapshot;
  after: Snapshot;
};
type Result = { kind: "failed" | "unknown"; providerId: string | null } | {
  kind: "succeeded";
  providerId: string;
  before: Snapshot;
  after: Snapshot;
};
const instant = (s: string) => new Date(s).toISOString();
function due(s: string | null) {
  if (!s) return null;
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(s)) + "T00:00:00.000Z";
}
function matches(row: Item, expected: NonNullable<Snapshot>) {
  if ("startsAt" in expected) {
    const event = z.object({
      summary: z.string(),
      start: z.object({ dateTime: z.string() }),
      end: z.object({ dateTime: z.string() }),
      extendedProperties: z.object({
        private: z.object({ aiOperations: z.literal("planner") }),
      }),
    }).parse(row);
    return !row.recurringEventId && !row.recurrence &&
      row.status !== "cancelled" && event.summary === expected.title &&
      instant(event.start.dateTime) === instant(expected.startsAt) &&
      instant(event.end.dateTime) === instant(expected.endsAt);
  }
  return !row.deleted && row.title === expected.title &&
    row.status === (expected.completed ? "completed" : "needsAction") &&
    (row.due == null ? null : instant(z.string().parse(row.due))) ===
      due(expected.dueAt);
}
function segment(s: string) {
  if (!s || s === "." || s === "..") throw new Error("invalid_google_resource");
  return encodeURIComponent(s);
}
// Only called after the canonical claim and validatePlannerAction. Never retry a mutation here.
export async function writeClaimedPlannerAction(
  a: PlannerAction,
  credentials: unknown,
  transport: typeof fetch,
): Promise<Result> {
  let providerId = a.providerObjectId;
  let sent = false;
  const failed = (): Result => ({
    kind: sent ? "unknown" : "failed",
    providerId,
  });
  try {
    const auth = session.parse(credentials);
    const op = a.operation;
    const mutation = !a.after
      ? "delete"
      : !a.before
      ? "create"
      : op === "google_task_complete"
      ? "complete"
      : "update";
    const shape = a.after ?? a.before;
    if (
      !shape || !z.uuid().safeParse(a.requestId).success ||
      a.timezone !== "Europe/London" ||
      (a.before === null) !== (providerId === null) ||
      op !==
        ("startsAt" in shape ? "google_calendar_event_" : "google_task_") +
          mutation ||
      (a.before && a.after &&
        ("startsAt" in a.before) !== ("startsAt" in a.after))
    ) return failed();
    if (
      !hasExactScopes(auth.scopes, GOOGLE_ROLE_SCOPES.personal_data_source) ||
      !auth.selected.includes(a.resourceId)
    ) return failed();
    if (a.after && "completed" in a.after) {
      if (a.before && "completed" in a.before) {
        if (
          mutation === "complete"
            ? a.before.completed || !a.after.completed ||
              a.before.title !== a.after.title ||
              a.before.dueAt !== a.after.dueAt
            : a.before.completed !== a.after.completed
        ) return failed();
      } else if (a.after.completed) return failed();
    }
    const calendar = a.operation.startsWith("google_calendar_");
    const root = calendar
      ? "https://www.googleapis.com/calendar/v3/calendars/" +
        segment(a.resourceId) + "/events"
      : "https://tasks.googleapis.com/tasks/v1/lists/" + segment(a.resourceId) +
        "/tasks";
    const headers = new Headers({ authorization: "Bearer " + auth.token });
    const request = (
      url: string,
      method = "GET",
      body?: unknown,
      etag?: string,
    ) => {
      const h = new Headers(headers);
      if (etag) h.set("if-match", etag);
      if (body) h.set("content-type", "application/json");
      return transport(url, {
        method,
        headers: h,
        redirect: "error",
        signal: AbortSignal.timeout(12000),
        body: body ? JSON.stringify(body) : undefined,
      });
    };
    let etag: string | undefined;
    if (a.before) {
      const prior = await request(
        root + "/" + segment(a.providerObjectId ?? ""),
      );
      if (!prior.ok) return failed();
      const row = item.parse(await prior.json());
      if (row.id !== providerId || !matches(row, a.before)) return failed();
      etag = row.etag;
    }
    const s = a.after;
    const create = a.before === null;
    const eventId = a.requestId.replaceAll("-", "").toLowerCase();
    const body = !s ? undefined : "startsAt" in s
      ? {
        summary: s.title,
        start: { dateTime: s.startsAt, timeZone: a.timezone },
        end: { dateTime: s.endsAt, timeZone: a.timezone },
        ...(create
          ? {
            id: eventId,
            extendedProperties: { private: { aiOperations: "planner" } },
          }
          : {}),
      }
      : a.operation === "google_task_complete"
      ? { status: "completed" }
      : { title: s.title, due: due(s.dueAt) };
    const url = create ? root : root + "/" + segment(a.providerObjectId ?? "");
    if (create && calendar) providerId = eventId;
    sent = true;
    const response = await request(
      url,
      !s ? "DELETE" : create ? "POST" : "PATCH",
      body,
      etag,
    );
    if (!response.ok) {
      if ([400, 401, 403, 404, 412, 429].includes(response.status)) {
        return { kind: "failed", providerId };
      }
      return failed();
    }
    if (s) {
      const written = item.parse(await response.json());
      if (providerId && written.id !== providerId) return failed();
      providerId = written.id;
    }
    if (!providerId) return failed();
    const read = await request(root + "/" + segment(providerId));
    if (!s) {
      if (read.status !== 404 && read.status !== 410) {
        if (!read.ok) return failed();
        const deleted = item.parse(await read.json());
        if (
          deleted.id !== providerId ||
          !(calendar
            ? deleted.status === "cancelled"
            : deleted.deleted === true)
        ) return failed();
      }
    } else {
      if (!read.ok) return failed();
      const row = item.parse(await read.json());
      if (row.id !== providerId || !matches(row, s)) return failed();
    }
    return { kind: "succeeded", providerId, before: a.before, after: s };
  } catch {
    return failed();
  }
}
