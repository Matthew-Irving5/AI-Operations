/** Read only from the server environment. This policy never grants identity or AAL2. */
export function siteMfaRequired(): boolean {
  return Deno.env.get("AI_OPS_SITE_MFA_MODE") !== "temporary-pause";
}
