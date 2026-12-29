'use server';

import { z } from 'zod';
import { createSupabaseServerClient } from '../../../lib/supabase-server';
import {
  readConversationTimeline,
  type ConversationTimelineCursor,
} from '../../../lib/conversation-timeline';
import { safeExternalUrl } from '../../../lib/report-citations';

const id = z.string().uuid();
const cursor = z.strictObject({ id, at: z.string().datetime({ offset: true }) });
const action = z.object({ id, title: z.string(), status: z.string() });
const evidence = z.object({
  id,
  title: z.string(),
  source_url: z.string().nullable(),
  source_type: z.string(),
  workflow_run_id: id.nullable(),
});

export async function readHistory(thread: string, before?: ConversationTimelineCursor) {
  if (!id.safeParse(thread).success || (before !== undefined && !cursor.safeParse(before).success))
    return null;
  try {
    const client = await createSupabaseServerClient();
    const page = await readConversationTimeline(client, thread, {
      limit: 50,
      ...(before ? { cursor: before } : {}),
    });
    if (!page) return null;
    const links = page.items.flatMap((item) => item.links);
    const ids = (type: string) => [
      ...new Set(links.filter((link) => link.entityType === type).map((link) => link.entityId)),
    ];
    const actions = ids('action'),
      sources = ids('evidence_reference');
    const context: Record<string, { label: string; href: string | null }> = {};
    if (actions.length || sources.length) {
      const {
        data: { user },
      } = await client.auth.getUser();
      if (!user) return null;
      if (actions.length) {
        const rows = await client
          .from('actions')
          .select('id,title,status')
          .eq('user_id', user.id)
          .in('id', actions);
        const parsed = z.array(action).safeParse(rows.data);
        if (!rows.error && parsed.success)
          for (const row of parsed.data)
            context['action:' + row.id] = { label: row.title + ' · ' + row.status, href: null };
      }
      if (sources.length) {
        const rows = await client.rpc('owned_conversation_sources', {
          p_thread: thread,
          p_ids: sources,
        });
        const parsed = z.array(evidence).safeParse(rows.data);
        if (!rows.error && parsed.success)
          for (const row of parsed.data)
            context['evidence_reference:' + row.id] = {
              label: row.title,
              href:
                row.source_type === 'external_url'
                  ? safeExternalUrl(row.source_url)
                  : row.workflow_run_id
                    ? '/ai-traces-audit?run=' + row.workflow_run_id
                    : null,
            };
      }
    }
    return {
      items: page.items,
      nextCursor: page.nextCursor,
      subject: page.conversation.subject,
      current_manager_code: page.conversation.current_manager_code,
      status: page.conversation.status,
      context,
    };
  } catch {
    return null;
  }
}
