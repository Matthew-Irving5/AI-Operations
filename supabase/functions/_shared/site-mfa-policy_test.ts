import { siteMfaRequired } from "./site-mfa-policy.ts";

Deno.test("site MFA defaults to required and recognises only the explicit temporary pause", () => {
  const key = "AI_OPS_SITE_MFA_MODE";
  const previous = Deno.env.get(key);
  try {
    Deno.env.delete(key);
    if (!siteMfaRequired()) throw new Error("missing mode must enforce MFA");
    for (
      const mode of [
        "",
        "false",
        "off",
        "TEMPORARY-PAUSE",
        "temporary-pause ",
        "required",
      ]
    ) {
      Deno.env.set(key, mode);
      if (!siteMfaRequired()) throw new Error("unexpected mode accepted");
    }
    Deno.env.set(key, "temporary-pause");
    if (siteMfaRequired()) throw new Error("explicit temporary mode ignored");
    Deno.env.delete(key);
    if (!siteMfaRequired()) throw new Error("restoration failed");
  } finally {
    if (previous === undefined) Deno.env.delete(key);
    else Deno.env.set(key, previous);
  }
});
