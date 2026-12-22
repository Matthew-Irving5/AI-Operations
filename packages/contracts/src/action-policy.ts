import { z } from 'zod';

export const canonicalActionTypeSchema = z.enum([
  'google_calendar_event_create',
  'google_calendar_event_update',
  'google_calendar_event_delete',
  'google_task_create',
  'google_task_update',
  'google_task_complete',
  'google_task_delete',
  'local_worker_manifest_mutation',
  'review_prompt_promotion',
]);

export type CanonicalActionType = z.infer<typeof canonicalActionTypeSchema>;
