export interface LinkValidator {
  safeParse(value: unknown): {
    success: true;
    data: {
      id: string;
      userId: string;
      conversationId: string;
      messageId: string | null;
      entityType: string;
      entityId: string;
      relation: string;
    };
  } | { success: false };
}

/** Project only canonical link metadata for the current owner's visible messages. */
export function compactLinks(
  rows: unknown[],
  owner: string,
  conversationId: string,
  visibleMessageIds: readonly string[],
  conversationEntityLinkSchema: LinkValidator,
) {
  const visible = new Set(visibleMessageIds);
  const result = new Map<
    string,
    Array<{
      id: string;
      entityType: string;
      entityId: string;
      relation: string;
    }>
  >();
  const seen = new Set<string>();
  for (const row of rows) {
    if (typeof row !== "object" || row === null) {
      throw new Error("invalid_link");
    }
    const r = row as Record<string, unknown>;
    const parsed = conversationEntityLinkSchema.safeParse({
      contractVersion: 1,
      id: r.id,
      conversationId: r.conversation_id,
      userId: r.user_id,
      messageId: r.message_id,
      entityType: r.entity_type,
      entityId: r.entity_id,
      relation: r.relation,
      createdAt: r.created_at,
    });
    if (!parsed.success) throw new Error("invalid_link");
    const link = parsed.data;
    if (
      link.userId !== owner || link.conversationId !== conversationId ||
      !link.messageId || !visible.has(link.messageId) || seen.has(link.id)
    ) {
      throw new Error("invalid_link_scope");
    }
    seen.add(link.id);
    const links = result.get(link.messageId) ?? [];
    links.push({
      id: link.id,
      entityType: link.entityType,
      entityId: link.entityId,
      relation: link.relation,
    });
    result.set(link.messageId, links);
  }
  for (const links of result.values()) {
    links.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  }
  return result;
}
