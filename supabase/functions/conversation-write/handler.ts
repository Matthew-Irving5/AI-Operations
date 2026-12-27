import { z } from "npm:zod@4.6.6";
import { getAal2Identity } from "../_shared/auth-assurance.ts";
import { readBearerToken, type UserLookup } from "../_shared/auth-contract.ts";

type Params = {
  p_user_id: string;
  p_originating_channel: "web_chat";
  p_manager_code: string;
  p_subject: string;
  p_correlation_id: string;
};

type Dependencies = {
  lookup: UserLookup;
  allowed: (jwt: string) => Promise<boolean>;
  quota: (id: string) => Promise<boolean>;
  manager: z.ZodType<string>;
  create: (
    args: Params,
  ) => Promise<{ data: unknown; error: { code: string } | null }>;
};

const result = z.strictObject({
  conversation_id: z.uuid(),
  created: z.boolean(),
});
const failure = (code: string, status: number) =>
  Response.json({ code }, { status });

export async function handle(request: Request, deps: Dependencies) {
  if (request.method !== "POST") return failure("method_not_allowed", 405);
  const jwt = readBearerToken(request);
  if (!jwt) return failure("unauthorised", 401);
  const { user } = await getAal2Identity(jwt, deps.lookup);
  if (!user) return failure("unauthorised", 401);
  try {
    if (!await deps.allowed(jwt)) return failure("forbidden", 403);
    const input = z.strictObject({
      operation: z.literal("create"),
      originatingChannel: z.literal("web_chat"),
      managerCode: deps.manager,
      subject: z.string().trim().min(1).max(998),
      correlationId: z.uuid(),
    }).safeParse(await request.json().catch(() => null));
    if (!input.success) return failure("invalid_conversation_input", 400);
    if (!await deps.quota(user.id)) return failure("rate_limited", 429);
    const { data, error } = await deps.create({
      p_user_id: user.id,
      p_originating_channel: input.data.originatingChannel,
      p_manager_code: input.data.managerCode,
      p_subject: input.data.subject,
      p_correlation_id: input.data.correlationId,
    });
    if (error?.code === "42501") return failure("forbidden", 403);
    if (error?.code === "22023") {
      return failure("invalid_conversation_input", 400);
    }
    if (error?.code === "23505") return failure("conversation_conflict", 409);
    const row = result.safeParse(data);
    if (error || !row.success) return failure("conversation_unavailable", 502);
    return Response.json({
      conversationId: row.data.conversation_id,
      created: row.data.created,
    });
  } catch {
    return failure("conversation_unavailable", 502);
  }
}
