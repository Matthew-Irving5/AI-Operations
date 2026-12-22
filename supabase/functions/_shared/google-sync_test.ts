import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  APPROVED_GOOGLE_SCOPES,
  discoverProviderSources,
  GoogleSyncError,
  hasExactGoogleRoleScopes,
  hasExactGoogleScopes,
  shouldRecoverGmailHistoryCursor,
  shouldSeedGmailCursor,
} from "./google-sync.ts";

Deno.test("Google personal-data scope contract accepts exactly its six approved scopes", () => {
  assert(hasExactGoogleScopes([...APPROVED_GOOGLE_SCOPES]));
  assert(hasExactGoogleScopes([...APPROVED_GOOGLE_SCOPES].reverse()));
});

Deno.test("Google communication roles permit Gmail only and share a distinct environment binding", () => {
  const scopes = [
    "openid",
    "email",
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.send",
  ];
  assert(hasExactGoogleRoleScopes("ai_operations_mailbox", scopes));
  assert(hasExactGoogleRoleScopes("ai_operations_mailbox_staging", scopes));
  assertEquals(
    hasExactGoogleRoleScopes("ai_operations_mailbox", [
      ...scopes,
      "https://www.googleapis.com/auth/calendar.readonly",
    ]),
    false,
  );
});

Deno.test("Google scope contract rejects missing, extra, and duplicate scopes", () => {
  assertEquals(hasExactGoogleScopes(APPROVED_GOOGLE_SCOPES.slice(0, 5)), false);
  assertEquals(
    hasExactGoogleScopes([
      ...APPROVED_GOOGLE_SCOPES,
      "https://www.googleapis.com/auth/contacts.readonly",
    ]),
    false,
  );
  assertEquals(
    hasExactGoogleScopes([
      ...APPROVED_GOOGLE_SCOPES,
      APPROVED_GOOGLE_SCOPES[0],
    ]),
    false,
  );
});

Deno.test("Gmail history recovery is bounded to one baseline", () => {
  assert(shouldRecoverGmailHistoryCursor(404, false));
  assert(shouldRecoverGmailHistoryCursor(400, false));
  assertEquals(shouldRecoverGmailHistoryCursor(404, true), false);
  assertEquals(shouldRecoverGmailHistoryCursor(500, false), false);
});

Deno.test("Gmail first sync seeds a cursor instead of enumerating an unbounded Inbox", () => {
  assert(shouldSeedGmailCursor(null));
  assertEquals(shouldSeedGmailCursor("123456"), false);
});

Deno.test("Google sync errors retain safe stage and provider diagnostics", () => {
  const error = new GoogleSyncError(
    "provider_request_failed",
    403,
    "calendar_list",
    "accessnotconfigured",
  );
  assertEquals(error.message, "provider_request_failed");
  assertEquals(error.stage, "calendar_list");
  assertEquals(error.status, 403);
  assertEquals(error.providerError, "accessnotconfigured");
});

Deno.test("empty Drive selection makes only authorised paginated Calendar requests", async () => {
  for (const configuration of [{}, { selected_drive_file_ids: [] }]) {
    const requests: string[] = [];
    const result = await discoverProviderSources(
      configuration,
      "fixture",
      (input, init) => {
        requests.push(String(input));
        assertEquals(
          new Headers(init?.headers).get("authorization"),
          "Bearer fixture",
        );
        return Promise.resolve(Response.json(
          requests.length === 1
            ? {
              items: [{ id: "one", summary: "Calendar" }],
              nextPageToken: "next",
            }
            : { items: [{ id: "two", timeZone: "Europe/London" }] },
        ));
      },
    );
    const calendar =
      "https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=250";
    assertEquals(requests, [calendar, calendar + "&pageToken=next"]);
    assertEquals(result, {
      calendars: [
        { id: "one", summary: "Calendar", timeZone: null },
        { id: "two", summary: "two", timeZone: "Europe/London" },
      ],
      driveFiles: [],
    });
  }
});
