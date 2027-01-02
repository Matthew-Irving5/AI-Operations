import { z } from 'zod';
import { buildSpendBreakdown, type SpendBreakdown } from './spend-breakdown';
import { buildCareerEvidenceSnapshot, type CareerEvidenceSnapshot } from './career-summary';
import {
  createSupabaseAccessTokenClient,
  createSupabaseServerClient,
  getAuthenticatedServerAccessToken,
} from './supabase-server';

const reportSchema = z.object({
  run_id: z.string().uuid().nullish(),
  id: z.string().uuid(),
  title: z.string(),
  report_type: z.string(),
  summary: z.string(),
  status: z.string(),
  created_at: z.string(),
});
const approvalSchema = z.object({
  id: z.string().uuid(),
  decision: z.string(),
  required_aal: z.string(),
  expires_at: z.string(),
  actions: z.object({ title: z.string(), risk_class: z.string() }).nullable(),
});
const detailFields = z.object({
  feedback_id: z.string().uuid().optional(),
  report_id: z.string().uuid().optional(),
  action_id: z.string().uuid().optional(),
  job_id: z.string().uuid().optional(),
  positive: z.boolean().optional(),
  attempt: z.number().int().nonnegative().optional(),
  duration_ms: z.number().nonnegative().optional(),
  categories: z
    .array(z.string().regex(/^[a-z0-9_-]{1,64}$/i))
    .max(32)
    .optional(),
});

export function safeTraceDetails(value: unknown) {
  const result = detailFields.safeParse(value);
  return result.success && Object.keys(result.data).length
    ? JSON.stringify(result.data, null, 2)
    : undefined;
}

const utcMinute = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
  .refine((value) => {
    const date = new Date(value + ':00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 16) === value;
  });
const traceFilters = z
  .object({
    run: z.union([z.literal(''), z.string().uuid()]).optional(),
    severity: z.enum(['', 'debug', 'info', 'warning', 'error']).optional(),
    from: z.union([z.literal(''), utcMinute]).optional(),
    to: z.union([z.literal(''), utcMinute]).optional(),
  })
  .refine(({ from, to }) => !from || !to || from <= to);

const traceSchema = z
  .object({
    id: z.string().uuid(),
    correlation_id: z.string().uuid(),
    run_id: z.string().uuid().nullable(),
    step_id: z.string().uuid().nullable(),
    ai_call_id: z.string().uuid().nullable(),
    parent_event_id: z.string().uuid().nullable(),
    environment: z.enum(['local', 'test', 'staging', 'production']).nullable(),
    build_version: z.string().nullable(),
    occurred_at: z.string().datetime({ offset: true }).nullable(),
    outcome: z.enum(['started', 'succeeded', 'failed', 'waiting', 'skipped']).nullable(),
    redacted_payload: z.unknown().optional().transform(safeTraceDetails),
    archive_reference: z
      .object({
        objectKey: z.string().min(1),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
        sizeBytes: z.number().int().nonnegative(),
        contentType: z.string().min(1),
      })
      .strict()
      .nullable(),
    event_type: z.string(),
    severity: z.string(),
    created_at: z.string(),
  })
  .transform(({ archive_reference, ...trace }) => ({
    ...trace,
    hasArchivedPayload: archive_reference !== null,
  }));
const feedbackSchema = z.object({
  report_id: z.string().uuid().nullish(),
  id: z.string().uuid(),
  positive: z.boolean(),
  categories: z.array(z.string()),
  status: z.string(),
  created_at: z.string(),
  reports: z
    .object({
      title: z.string(),
      report_type: z.string(),
      workflow_runs: z
        .object({
          correlation_id: z.string().uuid(),
          workflow_definitions: z.object({ code: z.string() }).nullish(),
        })
        .nullable(),
    })
    .nullable(),
});
const scheduleSchema = z.object({
  id: z.string().uuid(),
  cron_expression: z.string(),
  timezone: z.string(),
  next_due_at: z.string().nullable(),
  enabled: z.boolean(),
  workflow_definitions: z.object({ code: z.string() }).nullable(),
});
const forecastSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}-01$/),
  actual_spend: z.coerce.number(),
  expected_completed: z.coerce.number(),
  original_month_end: z.coerce.number(),
  adjusted_month_end: z.coerce.number(),
  confidence: z.string(),
});
const recurringCapSchema = z.object({
  budget_month: z.string().regex(/^\d{4}-\d{2}-01$/),
  hard_cap: z.string().regex(/^\d+(?:\.\d+)?$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
});
const callSchema = z.object({
  id: z.string().uuid(),
  model_id: z.string().nullable(),
  actual_cost: z.coerce.number().nullable(),
  estimated_cost: z.coerce.number(),
  status: z.string(),
  created_at: z.string(),
});
const timestamp = z.string().datetime({ offset: true });
export const queueJobSchema = z.object({
  id: z.uuid(),
  run_id: z.uuid(),
  job_type: z.string(),
  priority: z.number().int(),
  attempt_count: z.number().int().nonnegative(),
  maximum_attempts: z.number().int().positive(),
  status: z.enum([
    'queued',
    'leased',
    'awaiting_provider',
    'dead_letter',
    'succeeded',
    'cancelled',
  ]),
  available_at: z.union([timestamp, z.literal('infinity')]),
  lease_expires_at: timestamp.nullable(),
  can_cancel: z.boolean(),
  held: z.boolean(),
  workflow_runs: z.object({
    status: z.enum([
      'queued',
      'running',
      'waiting_for_dependency',
      'succeeded',
      'failed',
      'cancelled',
    ]),
    trigger: z.string(),
    correlation_id: z.string().uuid(),
    requested_at: timestamp,
    started_at: timestamp.nullable(),
    completed_at: timestamp.nullable(),
    error_code: z.string().nullable(),
    workflow_definitions: z.object({ code: z.string() }),
    manager: z.string().nullable(),
    objective: z.string(),
    parent: z.string().uuid().nullable(),
    conversation: z.string().uuid().nullable(),
    reports: z.array(z.string().uuid()),
    children: z.array(z.string().uuid()),
    steps: z.array(
      z.object({
        sequence: z.number(),
        code: z.string(),
        status: z.string(),
        attempts: z.number(),
        started: timestamp.nullable(),
        completed: timestamp.nullable(),
      }),
    ),
    calls: z.array(
      z.object({
        model: z.string().nullable(),
        currency: z.string().nullable(),
        status: z.string(),
        attempts: z.number(),
        cost: z.string().nullable(),
      }),
    ),
  }),
});
export type QueueJob = z.infer<typeof queueJobSchema>;
const personalEventSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  starts_at: z.string(),
  ends_at: z.string(),
  source: z.string(),
});
const reminderSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  due_at: z.string().nullable(),
  completed_at: z.string().nullable(),
  priority: z.number(),
  list_name: z.string(),
});
const routineSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  cadence: z.string(),
  active: z.boolean(),
});
const connectionSchema = z.object({
  id: z.string().uuid(),
  provider: z.string(),
  account_role: z.string(),
  environment: z.enum(['staging', 'production']),
  account_label: z.string(),
  status: z.string(),
  scopes: z.array(z.string()),
  created_at: z.string(),
  configuration: z.record(z.string(), z.unknown()).default({}),
});
const sourceFreshnessSchema = z.object({
  source: z.string(),
  last_source_at: z.string().nullable(),
  last_success_at: z.string().nullable(),
  expected_cadence: z.string().nullable(),
  state: z.string(),
  stale_reason: z.string().nullable().optional(),
});
const appleBridgeDeviceSchema = z.object({
  id: z.string().uuid(),
  label: z.string(),
  enabled_lists: z.array(z.string()),
  revoked_at: z.string().nullable(),
  last_seen_at: z.string().nullable(),
  created_at: z.string(),
});
const healthSummarySchema = z.object({
  summary_date: z.string(),
  metrics: z.record(z.string(), z.unknown()),
  data_confidence: z.string(),
  completeness: z.coerce.number(),
});
const healthFreshnessSchema = z.object({
  last_source_at: z.string().nullable(),
  last_success_at: z.string().nullable(),
  state: z.string(),
});
const financeCloseSchema = z.object({
  id: z.string().uuid(),
  period_start: z.string(),
  period_end: z.string(),
  close_kind: z.string(),
  readiness: z.string(),
  reconciled: z.boolean(),
});
const financeAccountSchema = z.object({
  id: z.string().uuid(),
  institution_name: z.string(),
  account_label: z.string(),
  account_type: z.string(),
  currency: z.string(),
  active: z.boolean(),
});
const financeCategorySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  active: z.boolean(),
});
const financeAdapterSchema = z.object({
  id: z.string().uuid(),
  spreadsheet_external_id: z.string(),
  configuration: z.record(z.string(), z.unknown()),
  read_only: z.literal(true),
});
const careerEvidenceSchema = z.object({
  repository_name: z.string(),
  evidence_kind: z.string(),
  source_url: z
    .string()
    .url()
    .refine((value) => {
      const url = new URL(value);
      return (
        url.protocol === 'https:' &&
        url.hostname === 'github.com' &&
        url.pathname.startsWith('/Matthew-Irving5/')
      );
    }),
  source_date: z.string().datetime({ offset: true }).nullable(),
  retrieved_at: z.string(),
});
const researchRunSchema = z.object({
  id: z.string().uuid(),
  manager_code: z.string(),
  status: z.string(),
  hard_cap_minor: z.number(),
  search_limit: z.number(),
  searches_used: z.number(),
  created_at: z.string(),
});
const watchSchema = z.object({
  id: z.string().uuid(),
  watch_kind: z.string(),
  expiry_at: z.string(),
  active: z.boolean(),
});
const digitalScanSchema = z.object({
  id: z.string().uuid(),
  device_id: z.string().uuid(),
  scan_kind: z.string(),
  status: z.string(),
  progress: z.number(),
  result_verified_at: z.string().nullable(),
  completed_at: z.string().nullable(),
  created_at: z.string(),
});
const workerHealthSchema = z.object({
  worker_version: z.string().nullable(),
  received_at: z.string(),
  status: z.object({
    capabilities: z.array(z.string()).default([]),
    compatibility: z
      .object({
        compatible: z.boolean(),
        code: z
          .enum([
            'worker_version_required',
            'worker_upgrade_required',
            'worker_capability_missing',
            'worker_capability_unsupported',
          ])
          .optional(),
        minimumVersion: z.string(),
        actualVersion: z.string().nullable().optional(),
        requiredCapabilities: z.array(z.string()),
        actualCapabilities: z.array(z.string()),
      })
      .optional(),
  }),
});
const workerDeviceSchema = z.object({
  id: z.string().uuid(),
  label: z.string(),
  state: z.string(),
  public_key_b64: z.string(),
  paired_at: z.string().nullable(),
  revoked_at: z.string().nullable(),
  last_heartbeat_at: z.string().nullable(),
  health: workerHealthSchema.nullable(),
  health_error: z.boolean(),
});
export type WorkerDevice = z.infer<typeof workerDeviceSchema>;

const onboardingItemSchema = z.object({
  code: z.string(),
  completed_at: z.string().nullable(),
});

export type PageData<T> = Readonly<{ data: T; error: string | null }>;

function parsedRows<T>(value: unknown, schema: z.ZodType<T[]>): PageData<T[]> {
  const result = schema.safeParse(value);
  return result.success
    ? { data: result.data, error: null }
    : { data: [], error: 'The platform returned an invalid response.' };
}

export async function reportsData(
  reportId?: string | string[],
): Promise<PageData<z.infer<typeof reportSchema>[]>> {
  if (reportId !== undefined && !z.uuid().safeParse(reportId).success)
    return { data: [], error: 'Choose a valid report ID.' };
  const client = await createSupabaseServerClient();
  const query = client
    .from('reports')
    .select('id,run_id,title,report_type,summary,status,created_at');
  const { data, error } = await (reportId ? query.eq('id', reportId) : query)
    .order('created_at', { ascending: false })
    .limit(50);
  return error
    ? { data: [], error: 'Reports could not be loaded.' }
    : parsedRows(data, z.array(reportSchema));
}

export async function feedbackCategoriesData(): Promise<
  PageData<Readonly<{ workflow_code: string; label: string }>[]>
> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client
    .from('feedback_categories')
    .select('workflow_code,label')
    .eq('active', true)
    .order('workflow_code')
    .order('label');
  const schema = z.array(z.object({ workflow_code: z.string(), label: z.string() }));
  return error
    ? { data: [], error: 'Feedback categories could not be loaded.' }
    : parsedRows(data, schema);
}

export async function approvalsData(): Promise<PageData<z.infer<typeof approvalSchema>[]>> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client
    .from('approvals')
    .select('id,decision,required_aal,expires_at,actions(title,risk_class)')
    .order('expires_at')
    .limit(50);
  return error
    ? { data: [], error: 'Approvals could not be loaded.' }
    : parsedRows(data, z.array(approvalSchema));
}

export async function tracesData(
  correlationId?: string | string[],
  filters: Record<string, string | string[] | undefined> = {},
): Promise<PageData<z.infer<typeof traceSchema>[]>> {
  const filter =
    correlationId === undefined || correlationId === ''
      ? null
      : z.string().uuid().safeParse(correlationId);
  if (filter && !filter.success) {
    return { data: [], error: 'Enter a valid correlation ID.' };
  }
  const parsed = traceFilters.safeParse(filters);
  if (!parsed.success) return { data: [], error: 'Check the run ID, severity and UTC time range.' };
  const { run, severity, from, to } = parsed.data;
  const client = await createSupabaseServerClient();
  let query = client
    .from('trace_events')
    .select(
      'id,correlation_id,run_id,step_id,ai_call_id,parent_event_id,environment,build_version,occurred_at,outcome,redacted_payload,archive_reference,event_type,severity,created_at',
    );
  if (filter?.success) query = query.eq('correlation_id', filter.data);
  if (run) query = query.eq('run_id', run);
  if (severity) query = query.eq('severity', severity);
  if (from) query = query.gte('created_at', from + ':00Z');
  if (to) query = query.lt('created_at', new Date(Date.parse(to + ':00Z') + 60000).toISOString());
  const { data, error } = await query.order('created_at', { ascending: false }).limit(100);
  return error
    ? { data: [], error: 'Traces could not be loaded.' }
    : parsedRows(data, z.array(traceSchema));
}

export async function feedbackEvaluations(ids: string[]) {
  if (!ids.length) return { data: [], error: null };
  const client = await createSupabaseServerClient();
  const { data, error } = await client.rpc('owned_feedback_evaluations', { p_feedback_ids: ids });
  return error
    ? { data: [], error: 'Evaluation results could not be loaded.' }
    : parsedRows(data, z.array(z.object({ feedback_id: z.string().uuid(), passed: z.boolean() })));
}

export async function feedbackData(
  reportId?: string | string[],
): Promise<PageData<z.infer<typeof feedbackSchema>[]>> {
  const client = await createSupabaseServerClient();
  if (reportId !== undefined && !z.uuid().safeParse(reportId).success)
    return { data: [], error: 'Choose a valid report ID.' };
  const query = client
    .from('feedback')
    .select(
      'id,report_id,positive,categories,status,created_at,reports(title,report_type,workflow_runs(correlation_id,workflow_definitions(code)))',
    );
  const { data, error } = await (reportId ? query.eq('report_id', reportId) : query)
    .order('created_at', { ascending: false })
    .limit(50);
  return error
    ? { data: [], error: 'Feedback could not be loaded.' }
    : parsedRows(data, z.array(feedbackSchema));
}

export async function schedulesData(): Promise<PageData<z.infer<typeof scheduleSchema>[]>> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client
    .from('workflow_schedules')
    .select('id,cron_expression,timezone,next_due_at,enabled,workflow_definitions(code)')
    .order('next_due_at')
    .limit(50);
  return error
    ? { data: [], error: 'Schedules could not be loaded.' }
    : parsedRows(data, z.array(scheduleSchema));
}

export async function spendData(): Promise<
  Readonly<{
    forecast: PageData<z.infer<typeof forecastSchema> | null>;
    recurringCap: PageData<z.infer<typeof recurringCapSchema> | null>;
    calls: PageData<z.infer<typeof callSchema>[]>;
    breakdown: PageData<SpendBreakdown | null>;
  }>
> {
  const client = await createSupabaseServerClient();
  const [forecast, calls, cap] = await Promise.all([
    client
      .from('spend_forecasts')
      .select(
        'month,actual_spend,expected_completed,original_month_end,adjusted_month_end,confidence',
      )
      .order('calculated_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    client
      .from('ai_calls')
      .select('id,model_id,actual_cost,estimated_cost,status,created_at')
      .order('created_at', { ascending: false })
      .limit(50),
    client.rpc('current_recurring_cap'),
  ]);
  const parsedCap = z.array(recurringCapSchema).max(1).safeParse(cap.data);
  const callHistory = calls.error
    ? { data: [], error: 'AI call history could not be loaded.' }
    : parsedRows(calls.data, z.array(callSchema));
  let breakdown: PageData<SpendBreakdown | null> = { data: null, error: null };
  if (callHistory.data.length > 0) {
    const ids = callHistory.data.map((call) => call.id);
    try {
      const detail = await client
        .from('ai_calls')
        .select(
          'id,model_id,actual_cost_text:actual_cost::text,estimated_cost_text:estimated_cost::text,workflow_runs(workflow_definitions(managers(code)))',
        )
        .in('id', ids);
      const data = detail.error ? null : buildSpendBreakdown(detail.data, ids);
      breakdown = data
        ? { data, error: null }
        : { data: null, error: 'Spend breakdown could not be loaded.' };
    } catch {
      breakdown = { data: null, error: 'Spend breakdown could not be loaded.' };
    }
  }
  return {
    forecast: forecast.error
      ? { data: null, error: 'Spend forecast could not be loaded.' }
      : forecast.data === null
        ? { data: null, error: null }
        : (() => {
            const result = forecastSchema.safeParse(forecast.data);
            return result.success
              ? { data: result.data, error: null }
              : { data: null, error: 'The platform returned an invalid response.' };
          })(),
    recurringCap: cap.error
      ? { data: null, error: 'Recurring hard cap could not be loaded.' }
      : !parsedCap.success
        ? { data: null, error: 'The platform returned an invalid recurring hard cap.' }
        : { data: parsedCap.data[0] ?? null, error: null },
    calls: callHistory,
    breakdown,
  };
}

export async function operationsData(): Promise<
  PageData<
    Readonly<{ running: number; queued: number; failed: number; approvals: number; stale: number }>
  >
> {
  const client = await createSupabaseServerClient();
  const [running, queued, failed, approvals, stale] = await Promise.all([
    client
      .from('workflow_runs')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'running'),
    client.from('job_queue').select('*', { count: 'exact', head: true }).eq('status', 'queued'),
    client.from('workflow_runs').select('*', { count: 'exact', head: true }).eq('status', 'failed'),
    client.from('approvals').select('*', { count: 'exact', head: true }).eq('decision', 'pending'),
    client.from('data_freshness').select('*', { count: 'exact', head: true }).eq('state', 'stale'),
  ]);
  if ([running, queued, failed, approvals, stale].some((query) => query.error))
    return {
      data: { running: 0, queued: 0, failed: 0, approvals: 0, stale: 0 },
      error: 'Operations metrics could not be loaded.',
    };
  return {
    data: {
      running: running.count ?? 0,
      queued: queued.count ?? 0,
      failed: failed.count ?? 0,
      approvals: approvals.count ?? 0,
      stale: stale.count ?? 0,
    },
    error: null,
  };
}

export async function queueJobsData(runId?: string | string[]): Promise<PageData<QueueJob[]>> {
  if (runId !== undefined && !z.uuid().safeParse(runId).success)
    return { data: [], error: 'Choose a valid run ID.' };
  const client = await createSupabaseServerClient();
  const { data, error } = await client.rpc(
    'owned_operations_queue',
    runId ? { p_run_id: runId } : {},
  );
  if (error)
    return {
      data: [],
      error:
        error.code === '42501'
          ? 'Verify your identity to view operations.'
          : 'Queue items could not be loaded.',
    };
  return parsedRows(data, z.array(queueJobSchema));
}
export async function personalOperationsData(): Promise<
  Readonly<{
    events: PageData<z.infer<typeof personalEventSchema>[]>;
    reminders: PageData<z.infer<typeof reminderSchema>[]>;
    routines: PageData<z.infer<typeof routineSchema>[]>;
  }>
> {
  const client = await createSupabaseServerClient();
  const horizon = new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString();
  const [events, reminders, routines] = await Promise.all([
    client
      .from('calendar_events')
      .select('id,title,starts_at,ends_at,source')
      .gte('ends_at', new Date().toISOString())
      .lte('starts_at', horizon)
      .order('starts_at')
      .limit(100),
    client
      .from('reminders')
      .select('id,title,due_at,completed_at,priority,list_name')
      .is('completed_at', null)
      .order('due_at')
      .limit(100),
    client
      .from('routines')
      .select('id,title,cadence,active')
      .eq('active', true)
      .order('title')
      .limit(100),
  ]);
  return {
    events: events.error
      ? { data: [], error: 'Calendar events could not be loaded.' }
      : parsedRows(events.data, z.array(personalEventSchema)),
    reminders: reminders.error
      ? { data: [], error: 'Reminders could not be loaded.' }
      : parsedRows(reminders.data, z.array(reminderSchema)),
    routines: routines.error
      ? { data: [], error: 'Routines could not be loaded.' }
      : parsedRows(routines.data, z.array(routineSchema)),
  };
}

export async function connectionsData(): Promise<PageData<z.infer<typeof connectionSchema>[]>> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client
    .from('connections')
    .select(
      'id,provider,account_role,environment,account_label,status,scopes,created_at,configuration',
    )
    .order('created_at', { ascending: false });
  return error
    ? { data: [], error: 'Connections could not be loaded.' }
    : parsedRows(data, z.array(connectionSchema));
}

export async function sourcePermissionsData(): Promise<
  Readonly<{
    connections: PageData<z.infer<typeof connectionSchema>[]>;
    freshness: PageData<z.infer<typeof sourceFreshnessSchema>[]>;
    appleDevices: PageData<z.infer<typeof appleBridgeDeviceSchema>[]>;
  }>
> {
  const client = await createSupabaseServerClient();
  const freshnessSources = [
    'google',
    'google_gmail',
    'google_calendar',
    'google_drive',
    'apple',
    'apple_bridge',
    'apple_health',
    'apple_calendar',
    'apple_reminders',
    'apple_location',
    'apple_screen_time',
  ];
  const freshnessQuery = await client
    .from('data_freshness')
    .select('source,last_source_at,last_success_at,expected_cadence,state,stale_reason')
    .in('source', freshnessSources);
  const freshnessResult = freshnessQuery.error
    ? await client
        .from('data_freshness')
        .select('source,last_source_at,last_success_at,expected_cadence,state')
        .in('source', freshnessSources)
    : freshnessQuery;
  const connectionsQuery = await client
    .from('connections')
    .select(
      'id,provider,account_role,environment,account_label,status,scopes,created_at,configuration',
    )
    .order('created_at', { ascending: false });
  const connections = connectionsQuery.error
    ? await client
        .from('connections')
        .select('id,provider,account_role,environment,account_label,status,scopes,created_at')
        .order('created_at', { ascending: false })
    : connectionsQuery;
  const [appleDevices] = await Promise.all([
    client
      .from('apple_bridge_devices')
      .select('id,label,enabled_lists,revoked_at,last_seen_at,created_at')
      .order('created_at', { ascending: false }),
  ]);
  return {
    connections: connections.error
      ? { data: [], error: 'Connections could not be loaded.' }
      : parsedRows(connections.data, z.array(connectionSchema)),
    freshness: freshnessResult.error
      ? { data: [], error: 'Source freshness could not be loaded.' }
      : parsedRows(freshnessResult.data, z.array(sourceFreshnessSchema)),
    appleDevices: appleDevices.error
      ? { data: [], error: 'Apple bridge devices could not be loaded.' }
      : parsedRows(appleDevices.data, z.array(appleBridgeDeviceSchema)),
  };
}

export async function healthData(): Promise<
  Readonly<{
    summaries: PageData<z.infer<typeof healthSummarySchema>[]>;
    importCount: PageData<number>;
    sampleCount: PageData<number>;
    rejectedCount: PageData<number>;
    freshness: PageData<z.infer<typeof healthFreshnessSchema> | null>;
  }>
> {
  const client = await createSupabaseServerClient();
  const [summaries, imports, samples, rejected, freshness] = await Promise.all([
    client
      .from('health_daily_summaries')
      .select('summary_date,metrics,data_confidence,completeness')
      .order('summary_date', { ascending: false })
      .limit(30),
    client.from('health_imports').select('*', { count: 'exact', head: true }),
    client.from('health_samples').select('*', { count: 'exact', head: true }),
    client.from('health_rejected_records').select('*', { count: 'exact', head: true }),
    client
      .from('data_freshness')
      .select('last_source_at,last_success_at,state')
      .eq('source', 'apple_health')
      .maybeSingle(),
  ]);
  return {
    summaries: summaries.error
      ? { data: [], error: 'Health summaries could not be loaded.' }
      : parsedRows(summaries.data, z.array(healthSummarySchema)),
    importCount: imports.error
      ? { data: 0, error: 'Health source status could not be loaded.' }
      : { data: imports.count ?? 0, error: null },
    sampleCount: samples.error
      ? { data: 0, error: 'Health sample count could not be loaded.' }
      : { data: samples.count ?? 0, error: null },
    rejectedCount: rejected.error
      ? { data: 0, error: 'Health rejection count could not be loaded.' }
      : { data: rejected.count ?? 0, error: null },
    freshness: freshness.error
      ? { data: null, error: 'Health freshness could not be loaded.' }
      : {
          data: freshness.data ? healthFreshnessSchema.parse(freshness.data) : null,
          error: null,
        },
  };
}

export async function financeData(): Promise<
  Readonly<{
    closes: PageData<z.infer<typeof financeCloseSchema>[]>;
    transactionCount: PageData<number>;
    accounts: PageData<z.infer<typeof financeAccountSchema>[]>;
    categories: PageData<z.infer<typeof financeCategorySchema>[]>;
    adapters: PageData<z.infer<typeof financeAdapterSchema>[]>;
  }>
> {
  const client = await createSupabaseServerClient();
  const [closes, transactions, accounts, categories, adapters] = await Promise.all([
    client
      .from('finance_close_periods')
      .select('id,period_start,period_end,close_kind,readiness,reconciled')
      .order('period_end', { ascending: false })
      .limit(24),
    client.from('finance_transactions').select('*', { count: 'exact', head: true }),
    client
      .from('finance_accounts')
      .select('id,institution_name,account_label,account_type,currency,active')
      .order('created_at', { ascending: false }),
    client.from('finance_categories').select('id,name,active').order('name', { ascending: true }),
    client
      .from('finance_sheet_adapters')
      .select('id,spreadsheet_external_id,configuration,read_only')
      .order('created_at', { ascending: false }),
  ]);
  return {
    closes: closes.error
      ? { data: [], error: 'Finance close state could not be loaded.' }
      : parsedRows(closes.data, z.array(financeCloseSchema)),
    transactionCount: transactions.error
      ? { data: 0, error: 'Finance transaction status could not be loaded.' }
      : { data: transactions.count ?? 0, error: null },
    accounts: accounts.error
      ? { data: [], error: 'Finance account mappings could not be loaded.' }
      : parsedRows(accounts.data, z.array(financeAccountSchema)),
    categories: categories.error
      ? { data: [], error: 'Finance category mappings could not be loaded.' }
      : parsedRows(categories.data, z.array(financeCategorySchema)),
    adapters: adapters.error
      ? { data: [], error: 'Finance source mappings could not be loaded.' }
      : parsedRows(adapters.data, z.array(financeAdapterSchema)),
  };
}

export async function careerData(): Promise<
  Readonly<{
    evidence: PageData<z.infer<typeof careerEvidenceSchema>[]>;
    sourceCount: PageData<number>;
    evidenceSnapshot: PageData<CareerEvidenceSnapshot | null>;
  }>
> {
  const client = await createSupabaseServerClient();
  const [evidence, sources, summaryEvidence] = await Promise.all([
    client
      .from('career_github_evidence')
      .select('repository_name,evidence_kind,source_url,source_date,retrieved_at')
      .order('retrieved_at', { ascending: false })
      .limit(50),
    client
      .from('research_sources')
      .select('*', { count: 'exact', head: true })
      .eq('domain_area', 'career'),
    client
      .from('career_github_evidence')
      .select(
        'id,repository_external_id,repository_name,owner_login,evidence_kind,source_url,source_date,retrieved_at,payload',
      )
      .in('evidence_kind', ['repository', 'pull_request'])
      .order('retrieved_at', { ascending: false })
      .limit(100),
  ]);
  return {
    evidence: evidence.error
      ? { data: [], error: 'Career evidence could not be loaded.' }
      : parsedRows(evidence.data, z.array(careerEvidenceSchema)),
    sourceCount: sources.error
      ? { data: 0, error: 'Career sources could not be loaded.' }
      : { data: sources.count ?? 0, error: null },
    evidenceSnapshot: summaryEvidence.error
      ? { data: null, error: 'Career summary evidence could not be loaded.' }
      : buildCareerEvidenceSnapshot(summaryEvidence.data),
  };
}

export async function onDemandData(manager: 'travel' | 'procurement'): Promise<
  Readonly<{
    runs: PageData<z.infer<typeof researchRunSchema>[]>;
    watches: PageData<z.infer<typeof watchSchema>[]>;
  }>
> {
  const client = await createSupabaseServerClient();
  const [runs, watches] = await Promise.all([
    client
      .from('on_demand_research_runs')
      .select('id,manager_code,status,hard_cap_minor,search_limit,searches_used,created_at')
      .eq('manager_code', manager)
      .order('created_at', { ascending: false })
      .limit(25),
    manager === 'travel'
      ? client
          .from('travel_watches')
          .select('id,watch_kind,expiry_at,active')
          .order('expiry_at')
          .limit(25)
      : Promise.resolve({ data: [], error: null }),
  ]);
  return {
    runs: runs.error
      ? { data: [], error: 'On-demand research runs could not be loaded.' }
      : parsedRows(runs.data, z.array(researchRunSchema)),
    watches: watches.error
      ? { data: [], error: 'Watch status could not be loaded.' }
      : parsedRows(watches.data, z.array(watchSchema)),
  };
}

const digitalEvidence = z.object({
  results: z.array(
    z.object({
      id: z.uuid(),
      run_id: z.uuid().nullable(),
      bytes: z.number().int().nonnegative().nullable(),
      duplicates: z.number().int().nonnegative().nullable(),
      findings: z.array(z.string()),
    }),
  ),
  actions: z.array(
    z.object({
      id: z.uuid(),
      scan_id: z.uuid(),
      task: z.uuid().nullable(),
      operation: z.string().nullable(),
      state: z.string(),
      consumed_at: z.string().nullable(),
      restored_by: z.uuid().nullable(),
      purge_after: z.string().nullable(),
    }),
  ),
});
export async function digitalEstateData(includeEvidence = false): Promise<
  Readonly<{
    evidence: z.infer<typeof digitalEvidence> | null;
    scans: PageData<z.infer<typeof digitalScanSchema>[]>;
    devices: PageData<z.infer<typeof workerDeviceSchema>[]>;
    summary: Readonly<{
      pairedDevices: number;
      totalScans: number;
      last30DaysScans: number;
      pendingScans: number;
    }>;
    generatedAt: number;
  }>
> {
  // Revalidate/refresh the cookie-backed JWT before querying AAL2-protected
  // worker health. Pairing and fresh-MFA routes may rotate the session token;
  // using a stale cookie here makes the heartbeat row look unavailable.
  const accessToken = await getAuthenticatedServerAccessToken();
  const client = accessToken
    ? createSupabaseAccessTokenClient(accessToken)
    : await createSupabaseServerClient();
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60_000).toISOString();
  const generatedAt = Date.now();
  const [scans, devices, pairedCount, totalScanCount, last30Count, pendingCount] =
    await Promise.all([
      client
        .from('digital_scans')
        .select('id,device_id,scan_kind,status,progress,result_verified_at,created_at,completed_at')
        .order('created_at', { ascending: false })
        .limit(25),
      client
        .from('worker_devices')
        .select('id,label,state,public_key_b64,paired_at,revoked_at,last_heartbeat_at')
        .order('created_at', { ascending: false })
        .limit(25),
      client
        .from('worker_devices')
        .select('id', { count: 'exact', head: true })
        .neq('state', 'revoked'),
      client.from('digital_scans').select('id', { count: 'exact', head: true }),
      client
        .from('digital_scans')
        .select('id', { count: 'exact', head: true })
        .gte('created_at', cutoff),
      client
        .from('digital_scans')
        .select('id', { count: 'exact', head: true })
        .in('status', ['queued', 'running', 'waiting_for_device']),
    ]);
  const proof = includeEvidence ? await client.rpc('owned_digital_evidence') : null;
  const evidence = digitalEvidence.safeParse(proof?.data).data ?? null;
  const summary = {
    pairedDevices: pairedCount.count ?? 0,
    totalScans: totalScanCount.count ?? 0,
    last30DaysScans: last30Count.count ?? 0,
    pendingScans: pendingCount.count ?? 0,
  };
  if (devices.error) {
    return {
      scans: scans.error
        ? { data: [], error: 'Digital scans could not be loaded.' }
        : parsedRows(scans.data, z.array(digitalScanSchema)),
      devices: { data: [], error: 'Worker devices could not be loaded.' },
      evidence,
      summary,
      generatedAt,
    };
  }

  const healthResults = await Promise.all(
    devices.data.map(async (device) => {
      const result = await client
        .from('worker_heartbeats')
        .select('worker_version,received_at,status')
        .eq('device_id', device.id)
        .order('received_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      const parsedHealth =
        result.error || !result.data ? null : workerHealthSchema.safeParse(result.data);
      return {
        deviceId: device.id,
        health: parsedHealth?.success ? parsedHealth.data : null,
        healthError: Boolean(result.error || (parsedHealth && !parsedHealth.success)),
      };
    }),
  );
  const healthByDevice = new Map(healthResults.map((result) => [result.deviceId, result]));
  const rows = devices.data.map((device) => {
    const health = healthByDevice.get(device.id);
    return {
      ...device,
      health: health?.health ?? null,
      health_error: health?.healthError ?? false,
    };
  });
  const parsedDevices = workerDeviceSchema.array().safeParse(rows);
  return {
    scans: scans.error
      ? { data: [], error: 'Digital scans could not be loaded.' }
      : parsedRows(scans.data, z.array(digitalScanSchema)),
    devices: parsedDevices.success
      ? { data: parsedDevices.data, error: null }
      : { data: [], error: 'Worker device health could not be loaded.' },
    evidence,
    summary,
    generatedAt,
  };
}

export async function onboardingData(): Promise<
  Readonly<{
    items: PageData<z.infer<typeof onboardingItemSchema>[]>;
    accepted: PageData<boolean>;
  }>
> {
  const client = await createSupabaseServerClient();
  const [items, acceptance] = await Promise.all([
    client.from('onboarding_checklist_items').select('code,completed_at').order('code'),
    client.from('production_acceptances').select('accepted_at').maybeSingle(),
  ]);
  return {
    items: items.error
      ? { data: [], error: 'Onboarding state could not be loaded.' }
      : parsedRows(items.data, z.array(onboardingItemSchema)),
    accepted: acceptance.error
      ? { data: false, error: 'Production acceptance state could not be loaded.' }
      : { data: acceptance.data !== null, error: null },
  };
}

export async function personalProfileReadinessData(): Promise<
  Readonly<{ ready: boolean; error: string | null }>
> {
  const client = await createSupabaseServerClient();
  const [profile, locations, preferences] = await Promise.all([
    client.from('personal_profiles').select('planning_preferences,updated_at').maybeSingle(),
    client.from('personal_locations').select('id').limit(20),
    client.from('time_preferences').select('weekday').limit(7),
  ]);
  const failed = profile.error ?? locations.error ?? preferences.error;
  if (failed) return { ready: false, error: 'Personal profile readiness could not be verified.' };
  const planning = (profile.data?.planning_preferences ?? {}) as Record<string, unknown>;
  const required = [
    'normalWorkStart',
    'normalWorkEnd',
    'quietStart',
    'quietEnd',
    'maximumFocusDurationMinutes',
    'minimumUnscheduledBufferMinutes',
    'minimumEveningBufferMinutes',
    'preparationBufferMinutes',
    'travelBufferPercent',
    'minimumTravelBufferMinutes',
    'transportPreferences',
  ];
  const ready =
    Boolean(profile.data?.updated_at) &&
    (locations.data?.length ?? 0) > 0 &&
    new Set((preferences.data ?? []).map((item) => item.weekday)).size === 7 &&
    required.every(
      (field) =>
        planning[field] !== undefined && planning[field] !== null && planning[field] !== '',
    );
  return { ready, error: null };
}

export async function financeMappingReadinessData(): Promise<
  Readonly<{ ready: boolean; error: string | null }>
> {
  const client = await createSupabaseServerClient();
  const [accounts, categories, statements, transactions, closes] = await Promise.all([
    client.from('finance_accounts').select('id').eq('active', true).limit(1),
    client.from('finance_categories').select('id').eq('active', true).limit(1),
    client.from('finance_statements').select('id').eq('status', 'parsed').limit(1),
    client.from('finance_transactions').select('id', { count: 'exact', head: true }),
    client
      .from('finance_close_periods')
      .select('id')
      .eq('readiness', 'ready')
      .eq('reconciled', true)
      .limit(1),
  ]);
  const failed = [accounts, categories, statements, transactions, closes].find(
    (result) => result.error,
  );
  if (failed) return { ready: false, error: 'Finance mapping readiness could not be verified.' };
  return {
    ready:
      (accounts.data?.length ?? 0) > 0 &&
      (categories.data?.length ?? 0) > 0 &&
      (statements.data?.length ?? 0) > 0 &&
      (transactions.count ?? 0) > 0 &&
      (closes.data?.length ?? 0) > 0,
    error: null,
  };
}

export async function githubConnectionReadinessData(): Promise<
  Readonly<{
    ready: boolean;
    evidenceCount: number;
    latestRetrievedAt: string | null;
    error: string | null;
  }>
> {
  const client = await createSupabaseServerClient();
  const cutoff = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
  const evidence = await client
    .from('career_github_evidence')
    .select('id,retrieved_at', { count: 'exact' })
    .eq('owner_login', 'Matthew-Irving5')
    .like('source_url', 'https://github.com/Matthew-Irving5/%')
    .gte('retrieved_at', cutoff)
    .order('retrieved_at', { ascending: false })
    .limit(100);
  if (evidence.error) {
    return {
      ready: false,
      evidenceCount: 0,
      latestRetrievedAt: null,
      error: 'GitHub connection readiness could not be verified.',
    };
  }
  return {
    ready: (evidence.count ?? 0) > 0,
    evidenceCount: evidence.count ?? 0,
    latestRetrievedAt: evidence.data?.[0]?.retrieved_at ?? null,
    error: null,
  };
}

const providerId = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{1,255}$/)
  .nullable();
const deliveryRow = z
  .object({
    notification_id: z.uuid(),
    owner_id: z.uuid(),
    delivery_status: z.string(),
    recorded_at: z.iso.datetime({ offset: true }),
    sent_at: z.iso.datetime({ offset: true }).nullable(),
    provider_message_id: providerId,
    provider_thread_id: providerId,
    conversation_id: z.uuid().nullable(),
    report_id: z.uuid().nullable(),
    action_id: z.uuid().nullable(),
    run_id: z.uuid().nullable(),
  })
  .transform((row) => {
    const status =
      row.delivery_status === 'sent' && row.sent_at && row.provider_message_id
        ? 'Sent'
        : ['failed', 'dead_letter'].includes(row.delivery_status)
          ? 'Failed'
          : ['pending', 'queued', 'sending'].includes(row.delivery_status)
            ? 'Pending'
            : 'Unconfirmed';
    return {
      ...row,
      delivery_status: status,
      actionHref: row.action_id ? '/actions/' + row.action_id : null,
    };
  });
export async function deliveryStateData(): Promise<PageData<z.infer<typeof deliveryRow>[]>> {
  const client = await createSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await client.auth.getUser();
  if (authError || !user) return { data: [], error: 'Sign in to view delivery status.' };
  const { data, error } = await client.rpc('owned_delivery_state');
  if (error)
    return {
      data: [],
      error:
        error.code === '42501'
          ? 'Delivery status requires verification.'
          : 'Delivery status could not be loaded.',
    };
  return parsedRows(data, z.array(deliveryRow.refine((row) => row.owner_id === user.id)));
}

export async function deliveryActionData(id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  const client = await createSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await client.auth.getUser();
  if (!user || authError) return null;
  const { data, error } = await client
    .from('actions')
    .select('id,title,status')
    .eq('user_id', user.id)
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error('Action could not be loaded.');
  const result = z
    .object({ id: z.literal(id), title: z.string(), status: z.string() })
    .safeParse(data);
  return result.success ? result.data : null;
}
