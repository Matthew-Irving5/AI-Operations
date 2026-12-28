import { z } from 'zod';
import { createSupabaseServerClient } from './supabase-server';

const idSchema = z.string().uuid();
const linkSchema = z.object({
  user_id: idSchema,
  entity_id: idSchema,
  entity_type: z.string(),
  relation: z.string(),
  evidence_reference_id: idSchema,
});
const referenceSchema = z.object({
  id: idSchema,
  user_id: idSchema,
  source_type: z.string(),
  source_url: z.string().nullable(),
  title: z.string().min(1),
  expires_at: z.string().datetime({ offset: true }).nullable(),
});

export type ReportCitation = Readonly<{
  id: string;
  title: string;
  href: string;
  expiresAt: string | null;
}>;

function safeExternalUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' &&
      url.hostname &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/** Select only explicit supporting external sources for this owner's section. */
export function selectReportCitations(
  ownerId: string,
  sectionId: string,
  links: readonly unknown[],
  references: readonly unknown[],
): ReportCitation[] {
  const supportedIds = new Set<string>();
  for (const value of links) {
    const parsed = linkSchema.safeParse(value);
    if (
      parsed.success &&
      parsed.data.user_id === ownerId &&
      parsed.data.entity_id === sectionId &&
      parsed.data.entity_type === 'report_section' &&
      parsed.data.relation === 'supports'
    ) {
      supportedIds.add(parsed.data.evidence_reference_id);
    }
  }
  const citations = new Map<string, ReportCitation>();
  for (const value of references) {
    const parsed = referenceSchema.safeParse(value);
    if (!parsed.success) continue;
    const ref = parsed.data;
    const href = safeExternalUrl(ref.source_url);
    if (
      ref.user_id === ownerId &&
      ref.source_type === 'external_url' &&
      supportedIds.has(ref.id) &&
      href
    ) {
      citations.set(ref.id, { id: ref.id, title: ref.title, href, expiresAt: ref.expires_at });
    }
  }
  return [...citations.values()];
}

const sectionSchema = z.object({
  id: idSchema,
  report_id: idSchema,
  title: z.string(),
  content: z.string(),
  display_order: z.number().int().nonnegative(),
});

export type ReportSection = z.infer<typeof sectionSchema> & { citations: ReportCitation[] };

/** Read sections through the authenticated client and section ownership policy. */
export async function reportSectionsWithCitations(reportIds: readonly string[]): Promise<{
  data: ReportSection[];
  error: string | null;
}> {
  if (!reportIds.every((id) => idSchema.safeParse(id).success)) {
    return { data: [], error: 'Report section could not be loaded.' };
  }
  if (reportIds.length === 0) return { data: [], error: null };
  const client = await createSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await client.auth.getUser();
  if (authError || !user) return { data: [], error: 'Sign in to view report sources.' };

  const sections = await client
    .from('report_sections')
    .select('id,report_id,title,content,display_order')
    .in('report_id', [...new Set(reportIds)])
    .order('display_order');
  const parsed = z.array(sectionSchema).safeParse(sections.data);
  if (
    sections.error ||
    !parsed.success ||
    parsed.data.some((row) => !reportIds.includes(row.report_id))
  ) {
    return { data: [], error: 'Report section could not be loaded.' };
  }
  if (parsed.data.length === 0) return { data: [], error: null };

  const links = await client
    .from('evidence_links')
    .select('user_id,entity_id,entity_type,relation,evidence_reference_id')
    .eq('user_id', user.id)
    .in(
      'entity_id',
      parsed.data.map((row) => row.id),
    )
    .eq('entity_type', 'report_section')
    .eq('relation', 'supports');
  if (links.error)
    return {
      data: parsed.data.map((row) => ({ ...row, citations: [] })),
      error: 'Report sources could not be loaded.',
    };
  const ids = (links.data ?? []).flatMap((row: { evidence_reference_id: unknown }) =>
    idSchema.safeParse(row.evidence_reference_id).success
      ? [row.evidence_reference_id as string]
      : [],
  );
  if (ids.length === 0)
    return {
      data: parsed.data.map((row) => ({ ...row, citations: [] })),
      error: null,
    };
  const references = await client
    .from('evidence_references')
    .select('id,user_id,source_type,source_url,title,expires_at')
    .eq('user_id', user.id)
    .in('id', [...new Set(ids)]);
  if (references.error)
    return {
      data: parsed.data.map((row) => ({ ...row, citations: [] })),
      error: 'Report sources could not be loaded.',
    };
  return {
    data: parsed.data.map((row) => ({
      ...row,
      citations: selectReportCitations(user.id, row.id, links.data ?? [], references.data ?? []),
    })),
    error: null,
  };
}
