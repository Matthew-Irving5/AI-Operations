import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import {
  assertEquals,
  assertRejects,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { scopesForGoogleRole } from "./google-account-config.ts";
import {
  GoogleSyncError,
  revokeGoogleConnection,
  syncGoogleConnection,
} from "./google-sync.ts";

const userId = "11111111-1111-4111-8111-000000000001";
const connectionId = "22222222-2222-4222-8222-000000000002";
const envNames = [
  "APP_TOKEN_ENCRYPTION_KEY",
  "GOOGLE_OAUTH_CLIENT_ID",
  "GOOGLE_OAUTH_CLIENT_SECRET",
];

async function withFixtureCredentials(
  run: (encrypted: string) => Promise<void>,
) {
  const bytes = new Uint8Array(32);
  Deno.env.set(envNames[0], btoa(String.fromCharCode(...bytes)));
  Deno.env.set(envNames[1], "fixture-client");
  Deno.env.set(envNames[2], "fixture-secret");
  try {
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
    await run(encode(iv) + "." + encode(new Uint8Array(encrypted)));
  } finally {
    for (const name of envNames) Deno.env.delete(name);
  }
}

Deno.test("expired Google refresh disables only its connection without reading history", async () => {
  await withFixtureCredentials(async (encrypted) => {
    const requests: Array<
      { path: string; method: string; body: unknown; url: URL }
    > = [];
    const db = createClient("https://fixture.invalid", "fixture", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input, init) => {
          const url = new URL(String(input));
          const method = init?.method ?? "GET";
          const body: unknown = typeof init?.body === "string"
            ? JSON.parse(init.body)
            : null;
          requests.push({ path: url.pathname, method, body, url });
          if (url.pathname.endsWith("/connections") && method === "GET") {
            return Promise.resolve(Response.json({
              id: connectionId,
              user_id: userId,
              account_role: "personal_data_source",
              environment: "production",
              status: "connected",
              sync_enabled: true,
              scopes: [...scopesForGoogleRole("personal_data_source")],
              configuration: {},
            }));
          }
          if (url.pathname.endsWith("/connection_credentials")) {
            return Promise.resolve(
              Response.json({ encrypted_refresh_token: encrypted }),
            );
          }
          return Promise.resolve(Response.json(null));
        },
      },
    });
    const provider: string[] = [];
    await assertRejects(
      () =>
        syncGoogleConnection({
          database: db,
          connectionId,
          fetchImpl: (input) => {
            provider.push(String(input));
            return Promise.resolve(
              Response.json({ error: "invalid_grant" }, { status: 400 }),
            );
          },
        }),
      GoogleSyncError,
      "token_refresh_failed",
    );
    assertEquals(provider, ["https://oauth2.googleapis.com/token"]);
    assertEquals(requests.map((r) => r.path), [
      "/rest/v1/connections",
      "/rest/v1/connection_credentials",
      "/rest/v1/connections",
      "/rest/v1/rpc/record_source_freshness",
      "/rest/v1/rpc/record_source_freshness",
    ]);
    const update = requests[2];
    assertEquals(update.method, "PATCH");
    assertEquals(update.url.searchParams.get("user_id"), "eq." + userId);
    assertEquals(update.url.searchParams.get("id"), "eq." + connectionId);
    assertEquals(update.body, {
      status: "reauthentication_required",
      sync_enabled: false,
    });
    assertEquals(
      requests.slice(3).map((r) =>
        (r.body as Record<string, unknown>).p_source
      ),
      [
        "google_calendar",
        "google_drive",
      ],
    );
  });
});

Deno.test("repeated Google revoke never recontacts provider after credential deletion", async () => {
  await withFixtureCredentials(async (encrypted) => {
    let credential: string | null = encrypted;
    let status = "connected";
    const db = createClient("https://fixture.invalid", "fixture", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input, init) => {
          const url = new URL(String(input));
          const method = init?.method ?? "GET";
          if (url.pathname.endsWith("/connections")) {
            if (method === "PATCH") status = "revoked";
            return Promise.resolve(Response.json({
              id: connectionId,
              user_id: userId,
              provider: "google",
              account_role: "personal_data_source",
              status,
            }));
          }
          if (url.pathname.endsWith("/connection_credentials")) {
            if (method === "DELETE") {
              credential = null;
              return Promise.resolve(
                Response.json({ connection_id: connectionId }),
              );
            }
            return Promise.resolve(Response.json(
              credential ? { encrypted_refresh_token: credential } : null,
            ));
          }
          return Promise.resolve(Response.json(null));
        },
      },
    });
    let providerCalls = 0;
    const revoke = () =>
      revokeGoogleConnection(db, connectionId, userId, (input) => {
        assertEquals(String(input), "https://oauth2.googleapis.com/revoke");
        providerCalls++;
        return Promise.resolve(Response.json({}));
      });
    const first = await revoke();
    const second = await revoke();
    assertEquals(first.status, "revoked");
    assertEquals(second.status, "partially_revoked");
    assertEquals(second.credential_deleted, true);
    assertEquals(status, "revoked");
    assertEquals(credential, null);
    assertEquals(providerCalls, 1);
  });
});
