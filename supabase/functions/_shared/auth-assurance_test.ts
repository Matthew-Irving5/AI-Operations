import { getAal2Identity, getSiteOwnerIdentity } from "./auth-assurance.ts";

const assert = (condition: boolean) => {
  if (!condition) throw new Error("assertion_failed");
};

function tokenForClaims(claims: Record<string, unknown>): string {
  const payload = btoa(JSON.stringify(claims))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  return `header.${payload}.signature`;
}

Deno.test("AAL2 access token is checked after Auth validates the same JWT", async () => {
  const jwt = tokenForClaims({ sub: "user-1", aal: "aal2" });
  let receivedJwt = "";
  const identity = await getAal2Identity(jwt, (providedJwt) => {
    receivedJwt = providedJwt;
    return Promise.resolve({
      data: { user: { id: "user-1", email: "owner@example.com" } },
      error: null,
    });
  });

  assert(receivedJwt === jwt);
  assert(identity.user?.id === "user-1");
});

Deno.test("AAL2 access token rejects AAL1 and mismatched identity claims", async () => {
  const lookup = () =>
    Promise.resolve({
      data: { user: { id: "user-1" } },
      error: null,
    });
  assert(
    !(await getAal2Identity(
      tokenForClaims({ sub: "user-1", aal: "aal1" }),
      lookup,
    )).user,
  );
  assert(
    !(await getAal2Identity(
      tokenForClaims({ sub: "user-2", aal: "aal2" }),
      lookup,
    )).user,
  );
});

Deno.test("AAL2 access token rejects failed Auth validation and malformed JWTs", async () => {
  assert(
    !(await getAal2Identity(
      tokenForClaims({ sub: "user-1", aal: "aal2" }),
      () =>
        Promise.resolve({
          data: { user: null },
          error: new Error("invalid_token"),
        }),
    )).user,
  );
  assert(
    !(await getAal2Identity("not-a-jwt", () =>
      Promise.resolve({
        data: { user: { id: "user-1" } },
        error: null,
      }))).user,
  );
  assert(
    !(await getAal2Identity("  ", () =>
      Promise.resolve({
        data: { user: { id: "user-1" } },
        error: new Error("lookup_failed"),
      }))).user,
  );
});

Deno.test("site policy permits only validated owner sessions and preserves actual assurance", async () => {
  const key = "AI_OPS_SITE_MFA_MODE";
  const previous = Deno.env.get(key);
  const owner = { id: "owner", email: "owner@example.test" };
  const lookup =
    (user: { id: string; email?: string } | null, error: Error | null = null) =>
    () => Promise.resolve({ data: { user }, error });
  const low = tokenForClaims({ sub: owner.id, aal: "aal1" });
  const high = tokenForClaims({ sub: owner.id, aal: "aal2" });
  try {
    for (const mode of [undefined, "temporary-pause", "invalid", undefined]) {
      if (mode === undefined) Deno.env.delete(key);
      else Deno.env.set(key, mode);
      const check = async (jwt: string, auth = lookup(owner)) =>
        (await getSiteOwnerIdentity(jwt, auth, owner.email)).user;
      assert(await check(high) === owner);
      assert(await check(low) === (mode === "temporary-pause" ? owner : null));
      assert((await getAal2Identity(low, lookup(owner))).user === null);
      for (const jwt of [low, high]) {
        assert(
          await check(
            jwt,
            lookup({ ...owner, email: "other@example.test" }),
          ) === null,
        );
        assert(await check(jwt, lookup({ id: owner.id })) === null);
        assert(await check(jwt, lookup({ ...owner, id: "other" })) === null);
        assert(await check(jwt, lookup(null)) === null);
        assert(
          await check(jwt, lookup(owner, new Error("invalid_token"))) === null,
        );
      }
      for (
        const jwt of [
          "",
          "malformed",
          tokenForClaims({ sub: owner.id }),
          tokenForClaims({ sub: owner.id, aal: "unexpected" }),
        ]
      ) {
        assert(await check(jwt) === null);
      }
    }
  } finally {
    if (previous === undefined) Deno.env.delete(key);
    else Deno.env.set(key, previous);
  }
});
