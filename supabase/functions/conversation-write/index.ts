import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import {
  conversationSchema,
  conversationSemanticTypeSchema,
} from "../../../packages/contracts/src/conversations.ts";
import { consumeRateLimit } from "../_shared/rate-limit.ts";
import { handle } from "./handler.ts";

const url = Deno.env.get("SUPABASE_URL") ?? "";
const service = createClient(
  url,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
);
const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
Deno.serve((request) =>
  handle(request, {
    manager: conversationSchema.shape.originatingManagerCode,
    lookup: (jwt) => createClient(url, anon).auth.getUser(jwt),
    allowed: async (jwt) => {
      const caller = createClient(url, anon, {
        global: { headers: { Authorization: "Bearer " + jwt } },
      });
      const { data, error } = await caller.rpc("is_allowed_aal2");
      return !error && data === true;
    },
    quota: (id, operation) => consumeRateLimit(id, "conversation_" + operation),
    semantic: conversationSemanticTypeSchema,
    append: async (args) =>
      await service.rpc("append_owned_web_message", args).single(),
    create: async (args) =>
      await service.rpc("create_owned_conversation", args).single(),
  })
);
