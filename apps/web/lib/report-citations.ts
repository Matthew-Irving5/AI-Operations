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

export function safeExternalUrl(value: string | null): string | null {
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

  const sections = await client.rpc('owned_report_sections', {
    p_reports: [...new Set(reportIds)],
  });
  const parsed = z
    .array(sectionSchema.extend({ sources: z.array(referenceSchema) }))
    .safeParse(sections.data);
  if (
    sections.error ||
    !parsed.success ||
    parsed.data.some((row) => !reportIds.includes(row.report_id))
  )
    return { data: [], error: 'Report section could not be loaded.' };
  return {
    data: parsed.data.map(({ sources, ...row }) => ({
      ...row,
      citations: selectReportCitations(
        user.id,
        row.id,
        sources.map((source) => ({
          user_id: source.user_id,
          entity_id: row.id,
          entity_type: 'report_section',
          relation: 'supports',
          evidence_reference_id: source.id,
        })),
        sources,
      ),
    })),
    error: null,
  };
}
