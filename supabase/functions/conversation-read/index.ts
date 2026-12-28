import { conversationEntityLinkSchema } from "@ai-operations/contracts";
import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import { readBearerToken } from "../_shared/auth-contract.ts";
import { getAal2Identity } from "../_shared/auth-assurance.ts";
import { readPage } from "./read.ts";

const url = Deno.env.get("SUPABASE_URL") ?? "";
const service = createClient(
  url,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
);
Deno.serve(async (request) => {
  if (request.method !== "POST") {
    return Response.json({ code: "method_not_allowed" }, { status: 405 });
  }
  const jwt = readBearerToken(request);
  if (!jwt) return Response.json({ code: "unauthorised" }, { status: 401 });
  const caller = createClient(url, Deno.env.get("SUPABASE_ANON_KEY") ?? "", {
    global: { headers: { Authorization: "Bearer " + jwt } },
  });
  const { user } = await getAal2Identity(
    jwt,
    (token) => caller.auth.getUser(token),
  );
  if (!user) return Response.json({ code: "unauthorised" }, { status: 401 });
  const { data, error } = await caller.rpc("is_allowed_aal2");
  if (error || data !== true) {
    return Response.json({ code: "forbidden" }, { status: 403 });
  }
  return readPage(
    service,
    user.id,
    await request.json().catch(() => null),
    conversationEntityLinkSchema,
  );
});
