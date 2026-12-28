import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import {
  assert,
  assertEquals,
  assertRejects,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  APPROVED_GOOGLE_SCOPES,
  discoverProviderSources,
  fetchSelectedDriveFiles,
  GoogleSyncError,
  hasExactGoogleRoleScopes,
  hasExactGoogleScopes,
  persistSelectedDriveChanges,
  runSelectedDriveSync,
  shouldRecoverGmailHistoryCursor,
  shouldSeedGmailCursor,
} from "./google-sync.ts";

Deno.test("missing and empty Drive selections never start provider or cursor work", async () => {
  for (const configuration of [{}, { selected_drive_file_ids: [] }]) {
    let calls = 0;
    const result = await runSelectedDriveSync(configuration, () => {
      calls++;
      return Promise.resolve({ state: "fresh", count: 1 });
    });
    assertEquals(calls, 0);
    assertEquals(result, {
      state: "not_connected",
      count: 0,
      reason: "no_selected_files",
    });
  }
});

Deno.test("a selected Drive sync runs once", async () => {
  let calls = 0;
  const result = await runSelectedDriveSync({
    selected_drive_file_ids: ["file_A"],
  }, () => {
    calls++;
    return Promise.resolve({ state: "fresh", count: 1 });
  });
  assertEquals(calls, 1);
  assertEquals(result, { state: "fresh", count: 1 });
});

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

const driveBase = "https://www.googleapis.com/drive/v3/files/";
const fields = "?fields=id%2Cname%2CmimeType%2CmodifiedTime%2Ctrashed";
const metadata = { id: "file_A", name: "Report", mimeType: "application/pdf" };

Deno.test("selected Drive discovery requests each file directly with the authorised token", async () => {
  const requests: string[] = [];
  const result = await discoverProviderSources(
    { selected_drive_file_ids: ["file_A", "file-B"] },
    "fixture",
    (url, init) => {
      assertEquals(
        new Headers(init?.headers).get("authorization"),
        "Bearer fixture",
      );
      requests.push(String(url));
      return Promise.resolve(Response.json(
        requests.length === 1
          ? { items: [] }
          : requests.length === 2
          ? metadata
          : { ...metadata, id: "file-B", modifiedTime: "2026-01-01T00:00:00Z" },
      ));
    },
  );
  assertEquals(requests.slice(1), [
    driveBase + "file_A" + fields,
    driveBase + "file-B" + fields,
  ]);
  assertEquals(result.driveFiles, [{ ...metadata, modifiedTime: null }, {
    ...metadata,
    id: "file-B",
    modifiedTime: "2026-01-01T00:00:00Z",
  }]);
});

Deno.test("Drive denial or invalid metadata stops discovery without a listing fallback", async () => {
  for (
    const [status, body] of [
      [401, {}],
      [403, {}],
      [404, {}],
      [200, { ...metadata, id: "unselected" }],
      [200, { ...metadata, name: " " }],
      [200, { ...metadata, mimeType: "invalid" }],
      [200, { ...metadata, modifiedTime: "invalid" }],
      [200, { ...metadata, trashed: true }],
    ] as const
  ) {
    const requests: string[] = [];
    const error = await assertRejects(
      () =>
        discoverProviderSources(
          { selected_drive_file_ids: ["file_A", "file-B"] },
          "fixture",
          (url) => {
            requests.push(String(url));
            return Promise.resolve(
              requests.length === 1
                ? Response.json({ items: [] })
                : Response.json(body, { status }),
            );
          },
        ),
      GoogleSyncError,
    );
    assertEquals(error.stage, "drive_files");
    assertEquals(error.status, status);
    assertEquals(requests.slice(1), [driveBase + "file_A" + fields]);
  }
});

Deno.test("invalid or oversized selections make no Drive requests", async () => {
  for (
    const ids of [
      [".."],
      [""],
      ["file_A", "file_A"],
      ["file_A", null],
      Array.from({ length: 101 }, (_, i) => String(i)),
    ]
  ) {
    const requests: string[] = [];
    await assertRejects(
      () =>
        discoverProviderSources(
          { selected_drive_file_ids: ids },
          "fixture",
          (url) => {
            requests.push(String(url));
            return Promise.resolve(Response.json({ items: [] }));
          },
        ),
      GoogleSyncError,
    );
    assertEquals(requests.length, 1);
  }
});

Deno.test("Drive retries transient responses at the same selected file only", async () => {
  const requests: string[] = [];
  const result = await discoverProviderSources(
    { selected_drive_file_ids: ["file_A"] },
    "fixture",
    (url) => {
      requests.push(String(url));
      if (requests.length === 1) {
        return Promise.resolve(
          Response.json({ items: [] }),
        );
      }
      if (requests.length < 4) {
        return Promise.resolve(
          Response.json({}, { status: requests.length === 2 ? 429 : 503 }),
        );
      }
      return Promise.resolve(Response.json(metadata));
    },
  );
  assertEquals(requests.slice(1), Array(3).fill(driveBase + "file_A" + fields));
  assertEquals(result.driveFiles.length, 1);
});

Deno.test("Drive retry exhaustion fails closed", async () => {
  let count = 0;
  const error = await assertRejects(
    () =>
      discoverProviderSources(
        { selected_drive_file_ids: ["file_A"] },
        "fixture",
        () => {
          count++;
          return Promise.resolve(
            count === 1
              ? Response.json({ items: [] })
              : Response.json({}, { status: 503 }),
          );
        },
      ),
    GoogleSyncError,
  );
  assertEquals(count, 4);
  assertEquals(error.status, 503);
  assertEquals(error.stage, "drive_files");
});

Deno.test("Drive refresh fetches exact IDs and preserves checksum without listing or changes", async () => {
  const calls: string[] = [];
  const checksum = "a".repeat(32);
  const files = await fetchSelectedDriveFiles(
    { selected_drive_file_ids: ["file_A", "file-B"] },
    {},
    (url) => {
      const request = new URL(String(url));
      calls.push(request.pathname);
      assert(request.searchParams.get("fields")?.includes("md5Checksum"));
      return Promise.resolve(
        Response.json({
          ...metadata,
          id: request.pathname.split("/").pop(),
          md5Checksum: checksum,
        }),
      );
    },
    true,
  );
  assertEquals(calls, ["/drive/v3/files/file_A", "/drive/v3/files/file-B"]);
  assertEquals(files.map((f) => f.checksum), [checksum, checksum]);
});
Deno.test("Drive refresh rejects incomplete metadata without returning partial rows", async () => {
  for (const failure of [403, 404, "wrong-file", "bad-checksum"]) {
    let calls = 0;
    await assertRejects(
      () =>
        fetchSelectedDriveFiles(
          { selected_drive_file_ids: ["file_A", "file-B"] },
          {},
          () => {
            calls++;
            if (calls === 1) return Promise.resolve(Response.json(metadata));
            return Promise.resolve(
              typeof failure === "number"
                ? new Response(null, { status: failure })
                : Response.json({
                  ...metadata,
                  id: failure === "wrong-file" ? "other" : "file-B",
                  md5Checksum: failure === "bad-checksum" ? "bad" : undefined,
                }),
            );
          },
          true,
        ),
      GoogleSyncError,
    );
    assertEquals(calls, 2);
  }
});

const connection = { id: "connection", user_id: "owner" };
const current = {
  ...metadata,
  modifiedTime: "2026-01-01T00:00:00Z",
  checksum: null,
};
function driveStore(selected: string[], prior: unknown[]) {
  const writes: unknown[] = [];
  const client = createClient("https://example.invalid", "synthetic", {
    auth: { persistSession: false },
    global: {
      fetch: (input, init) => {
        const url = new URL(String(input));
        if (init?.method === "POST") {
          writes.push(JSON.parse(String(init.body)));
          return Promise.resolve(new Response(null, { status: 201 }));
        }
        assertEquals(url.searchParams.get("user_id"), "eq.owner");
        if (url.pathname.endsWith("/connections")) {
          assertEquals(url.searchParams.get("id"), "eq.connection");
          assertEquals(
            url.searchParams.get("account_role"),
            "eq.personal_data_source",
          );
          return Promise.resolve(
            Response.json([{
              configuration: { selected_drive_file_ids: selected },
            }]),
          );
        }
        assertEquals(url.searchParams.get("connection_id"), "eq.connection");
        assertEquals(url.searchParams.get("drive_file_id"), "in.(file_A)");
        return Promise.resolve(Response.json(prior));
      },
    },
  });
  return { client, writes };
}
const previous = {
  drive_file_id: "file_A",
  name: metadata.name,
  mime_type: metadata.mimeType,
  modified_at: "2026-01-01T01:00:00+01:00",
  checksum: null,
  selected: true,
  deleted_at: null,
};
Deno.test("Drive replay skips unchanged rows even with equivalent timestamp offsets", async () => {
  const { client, writes } = driveStore(["file_A"], [previous]);
  assertEquals(
    await persistSelectedDriveChanges(client, connection, [current]),
    0,
  );
  assertEquals(writes, []);
});
Deno.test("Drive writes only new or changed metadata under the same owner", async () => {
  for (const prior of [[], [{ ...previous, name: "Older" }]]) {
    const { client, writes } = driveStore(["file_A"], prior);
    assertEquals(
      await persistSelectedDriveChanges(client, connection, [current]),
      1,
    );
    assertEquals(writes, [[{
      ...previous,
      user_id: "owner",
      connection_id: "connection",
      modified_at: current.modifiedTime,
    }]]);
  }
});
Deno.test("Drive refresh cannot re-enable a file deselected during provider fetch", async () => {
  for (const ids of [[], ["file_A"]]) {
    const { client, writes } = driveStore(ids, [{
      ...previous,
      selected: false,
    }]);
    await assertRejects(
      () => persistSelectedDriveChanges(client, connection, [current]),
      GoogleSyncError,
      "drive_selection_changed",
    );
    assertEquals(writes, []);
  }
});

Deno.test("Google role guards reject Calendar, Tasks, Drive and Gmail scope escalation", () => {
  const personal = [...APPROVED_GOOGLE_SCOPES];
  const mail = [
    "openid",
    "email",
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.send",
  ];
  const calendar = "https://www.googleapis.com/auth/calendar.readonly";
  const tasks = "https://www.googleapis.com/auth/tasks";
  for (const required of [calendar, tasks]) {
    assertEquals(
      hasExactGoogleScopes(personal.filter((scope) => scope !== required)),
      false,
    );
    for (
      const role of [
        "ai_operations_mailbox",
        "ai_operations_mailbox_staging",
      ] as const
    ) {
      assertEquals(hasExactGoogleRoleScopes(role, [...mail, required]), false);
    }
  }
  for (
    const forbidden of [
      "https://www.googleapis.com/auth/drive",
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/gmail.send",
    ]
  ) {
    assertEquals(hasExactGoogleScopes([...personal, forbidden]), false);
  }
});
