begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(5);

select is(
  (select array_agg(label order by label) from public.feedback_categories
   where workflow_code = 'systems-daily-cost-capacity' and active and section_code is null),
  array['accuracy', 'cost', 'usefulness']::text[],
  'Systems daily feedback options'
);
select is(
  (select array_agg(label order by label) from public.feedback_categories
   where workflow_code = 'systems-weekly-quality-platform' and active and section_code is null),
  array['evidence', 'factual claim', 'recommendation']::text[],
  'Systems weekly feedback options'
);
select is(
  (select array_agg(label order by label) from public.feedback_categories
   where workflow_code = 'digital-estate-lightweight' and active and section_code is null),
  array['duplicate detection', 'file classification', 'missing folder', 'proposed location',
        'security finding', 'software inventory', 'storage recommendation', 'unsafe action']::text[],
  'Digital Estate lightweight feedback options'
);
select is(
  (select array_agg(label order by label) from public.feedback_categories
   where workflow_code = 'digital-estate-deep-scan' and active and section_code is null),
  array['duplicate detection', 'file classification', 'missing folder', 'proposed location',
        'security finding', 'software inventory', 'storage recommendation', 'unsafe action']::text[],
  'Digital Estate deep scan feedback options'
);
select is(
  (select array_agg(label order by label) from public.feedback_categories
   where workflow_code = 'digital-estate-archive-maintenance' and active and section_code is null),
  array['duplicate detection', 'file classification', 'missing folder', 'proposed location',
        'security finding', 'software inventory', 'storage recommendation', 'unsafe action']::text[],
  'Digital Estate archive feedback options'
);
select * from finish();
rollback;
