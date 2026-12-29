import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { scopesForGoogleRole } from "./google-account-config.ts";
import { syncGoogleConnection } from "./google-sync.ts";

Deno.test("Calendar sync reads events only for selected calendars and never other Google products", async () => {
  const bytes = new Uint8Array(32);
  const values: Record<string, string> = {
    APP_TOKEN_ENCRYPTION_KEY: btoa(String.fromCharCode(...bytes)),
    GOOGLE_OAUTH_CLIENT_ID: "fixture-client",
    GOOGLE_OAUTH_CLIENT_SECRET: "fixture-secret",
  };
  const readEnv = (name: string) => values[name];
  {
    const key = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, [
      "encrypt",
    ]);
    const iv = new Uint8Array(12);
    const encrypted = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      new TextEncoder().encode("fixture-refresh"),
    );
    const encode = (value: Uint8Array) => btoa(String.fromCharCode(...value));
    const credential = encode(iv) + "." + encode(new Uint8Array(encrypted));
    for (
      const selected of [["allowed"], [], undefined, ["../other"], [
        "allowed",
        "allowed",
      ], ["bad\nid"]]
    ) {
      const db = createClient("https://fixture.invalid", "fixture", {
        auth: { persistSession: false, autoRefreshToken: false },
        global: {
          fetch: (input, init) => {
            const url = new URL(String(input));
            const method = init?.method ?? "GET";
            if (url.pathname.endsWith("/connections") && method === "GET") {
              return Promise.resolve(Response.json({
                id: "22222222-2222-4222-8222-000000000002",
                user_id: "11111111-1111-4111-8111-000000000001",
                account_role: "personal_data_source",
                environment: "production",
                status: "connected",
                sync_enabled: true,
                scopes: [...scopesForGoogleRole("personal_data_source")],
                configuration: {
                  selected_calendar_ids: selected,
                  selected_drive_file_ids: [],
                  selected_task_list_ids: ["unrelated-task-list"],
                },
              }));
            }
            if (url.pathname.endsWith("/connection_credentials")) {
              return Promise.resolve(
                Response.json({ encrypted_refresh_token: credential }),
              );
            }
            return Promise.resolve(Response.json(null));
          },
        },
      });
      const calls: string[] = [];
      await syncGoogleConnection({
        database: db,
        readEnv,
        connectionId: "22222222-2222-4222-8222-000000000002",
        fetchImpl: (input) => {
          const url = new URL(String(input));
          calls.push(url.origin + url.pathname);
          if (url.hostname === "oauth2.googleapis.com") {
            return Promise.resolve(
              Response.json({ access_token: "fixture-access" }),
            );
          }
          if (url.pathname.endsWith("/calendars/allowed")) {
            return Promise.resolve(
              Response.json({ id: "allowed", timeZone: "Europe/London" }),
            );
          }
          if (url.pathname.endsWith("/calendars/allowed/events")) {
            return Promise.resolve(
              Response.json({ items: [], nextSyncToken: "fixture-cursor" }),
            );
          }
          throw new Error("Unexpected provider resource");
        },
      });
      assertEquals(calls, [
        "https://oauth2.googleapis.com/token",
        ...(selected?.length === 1 && selected[0] === "allowed"
          ? [
            "https://www.googleapis.com/calendar/v3/calendars/allowed",
            "https://www.googleapis.com/calendar/v3/calendars/allowed/events",
          ]
          : []),
      ]);
    }
  }
});
