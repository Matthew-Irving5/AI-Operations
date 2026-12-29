import { describe, expect, it, vi } from 'vitest';
import { reportSectionsWithCitations, selectReportCitations } from './report-citations';

const mocks = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock('./supabase-server', () => ({ createSupabaseServerClient: mocks.createClient }));

const owner = '00000000-0000-4000-8000-000000000001';
const section = '00000000-0000-4000-8000-000000000002';
const source = '00000000-0000-4000-8000-000000000003';
const other = '00000000-0000-4000-8000-000000000004';
const link = {
  user_id: owner,
  entity_id: section,
  entity_type: 'report_section',
  relation: 'supports',
  evidence_reference_id: source,
};
const reference = {
  id: source,
  user_id: owner,
  source_type: 'external_url',
  source_url: 'https://example.org/research',
  title: 'Synthetic source',
  expires_at: null,
};

describe('report citations', () => {
  it('returns only explicitly supporting external sources for the owned section', () => {
    expect(selectReportCitations(owner, section, [link, link], [reference])).toEqual([
      {
        id: source,
        title: 'Synthetic source',
        href: 'https://example.org/research',
        expiresAt: null,
      },
    ]);
    for (const invalidLink of [
      { ...link, user_id: other },
      { ...link, entity_id: other },
      { ...link, entity_type: 'report' },
      { ...link, relation: 'context' },
    ]) {
      expect(selectReportCitations(owner, section, [invalidLink], [reference])).toEqual([]);
    }
    expect(
      selectReportCitations(owner, section, [link], [{ ...reference, user_id: other }]),
    ).toEqual([]);
  });

  it('omits malformed, non-external and potentially credential-bearing URLs', () => {
    for (const source_url of [
      'javascript:alert(1)',
      'http://example.org',
      'https://user:password@example.org',
      'https://example.org/path?token=secret',
      'https://example.org/path#access_token=secret',
      'not a URL',
    ]) {
      expect(selectReportCitations(owner, section, [link], [{ ...reference, source_url }])).toEqual(
        [],
      );
    }
    expect(
      selectReportCitations(
        owner,
        section,
        [link],
        [{ ...reference, source_type: 'legacy_reference' }],
      ),
    ).toEqual([]);
    expect(
      selectReportCitations(owner, section, [link], [{ ...reference, expires_at: 'invalid' }]),
    ).toEqual([]);
  });

  it('requires an authenticated user before reading sections', async () => {
    const from = vi.fn();
    mocks.createClient.mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: null }, error: null }) },
      from,
    });
    expect(await reportSectionsWithCitations([section])).toEqual({
      data: [],
      error: 'Sign in to view report sources.',
    });
    expect(from).not.toHaveBeenCalled();
  });

  it('loads only owned supporting links for sections in the requested reports', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          id: section,
          report_id: other,
          title: 'Section',
          content: 'Text',
          display_order: 0,
          sources: [reference, { ...reference, id: other, user_id: other }],
        },
      ],
    });
    mocks.createClient.mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: { id: owner } } }) },
      rpc,
    });
    const result = await reportSectionsWithCitations([other]);
    expect(result.error).toBeNull();
    expect(result.data[0]?.citations).toHaveLength(1);
    expect(result.data[0]?.citations[0]?.href).toBe('https://example.org/research');
    expect(rpc).toHaveBeenCalledWith('owned_report_sections', { p_reports: [other] });
    rpc.mockResolvedValue({ error: { message: 'sensitive' } });
    expect(await reportSectionsWithCitations([other])).toEqual({
      data: [],
      error: 'Report section could not be loaded.',
    });
  });
});
