-- Build Spec 23.8 applies to each Digital Estate report workflow.
insert into public.feedback_categories (workflow_code, section_code, label)
select workflow.code, null, category.label
from (values
  ('digital-estate-lightweight'),
  ('digital-estate-deep-scan'),
  ('digital-estate-archive-maintenance')
) as workflow(code)
cross join (values
  ('file classification'),
  ('proposed location'),
  ('duplicate detection'),
  ('unsafe action'),
  ('missing folder'),
  ('security finding'),
  ('storage recommendation'),
  ('software inventory')
) as category(label)
where not exists (
  select 1 from public.feedback_categories existing
  where existing.workflow_code = workflow.code
    and existing.section_code is null
    and existing.label = category.label
);
