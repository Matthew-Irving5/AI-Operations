BEGIN;
SELECT plan(12);

WITH grants AS (
  SELECT 'table' AS kind, n.nspname||'.'||c.relname AS object_name,
    CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE r.rolname END AS grantee,
    a.privilege_type, a.is_grantable
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r',c.relowner))) a
  LEFT JOIN pg_roles r ON r.oid=a.grantee
  WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')
    -- PostgreSQL 17 adds MAINTAIN, which is an engine maintenance privilege
    -- outside the app-role contract represented by this fingerprint.
    AND c.relname NOT IN ('health_training_plan_versions','health_training_session_outcomes') -- exact grants checked in AI-125 tests
    AND a.privilege_type <> 'MAINTAIN'
    AND (a.grantee=0 OR r.rolname IN ('anon','authenticated','service_role'))
  UNION ALL
  SELECT 'routine', n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',
    CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE r.rolname END,
    a.privilege_type, a.is_grantable
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
  LEFT JOIN pg_roles r ON r.oid=a.grantee
  WHERE n.nspname='public'
    AND (a.grantee=0 OR r.rolname IN ('anon','authenticated','service_role'))
)
SELECT is(
  (SELECT md5(string_agg(object_name||'|'||grantee||'|'||privilege_type||'|'||is_grantable::text, E'\n' ORDER BY object_name,grantee,privilege_type,is_grantable)) FROM grants WHERE kind='table'),
  'eb8d3ca3518397c3a137037fd49f6e0d',
  'local table ACL tuples match staging plus the reviewed run-step read grant and model-pricing SELECT-only contract'
);

SELECT is(
  (SELECT md5(coalesce(string_agg(c.relname||'.'||a.attname||'|'||CASE WHEN x.grantee=0 THEN 'PUBLIC' ELSE r.rolname END||'|'||x.privilege_type||'|'||x.is_grantable::text, E'\n' ORDER BY c.relname,a.attname,CASE WHEN x.grantee=0 THEN 'PUBLIC' ELSE r.rolname END,x.privilege_type,x.is_grantable),'')) FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(a.attacl) x LEFT JOIN pg_roles r ON r.oid=x.grantee WHERE n.nspname='public' AND a.attnum>0 AND NOT a.attisdropped AND a.attacl IS NOT NULL
    -- AI-130 checks the exact seven writer grants in ai130_opportunity_evidence.sql.
    AND NOT (c.relname='career_opportunities' AND x.grantee='service_role'::regrole
      AND x.privilege_type='INSERT' AND NOT x.is_grantable
      AND a.attname IN ('id','user_id','title','organisation','source_url','retrieved_at','opportunity_evidence'))
    AND (x.grantee=0 OR r.rolname IN ('anon','authenticated','service_role'))),
  'ee804668ba01c2706229dac649e0fade',
  'local column ACL tuples match the captured staging baseline plus the reviewed AI-13 schedule update grant'
);

WITH grants AS (
  SELECT n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' AS object_name,
    CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE r.rolname END AS grantee,
    a.privilege_type, a.is_grantable
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
  LEFT JOIN pg_roles r ON r.oid=a.grantee
  WHERE n.nspname='public'
    AND (a.grantee=0 OR r.rolname IN ('anon','authenticated','service_role'))
    -- Newer routines are validated against their exact grants by rpc_security.sql;
    -- the captured staging fingerprint predates these routines.
    AND p.oid NOT IN (
      -- AI-108 service-only acknowledgement is checked by rpc_security.sql.
      to_regprocedure('public.queue_approved_action(uuid,uuid,uuid,text,jsonb)'),
      to_regprocedure('public.acknowledge_gmail_delivery(uuid,text,text,text)'),
      -- AI-125 helper grants are checked in ai125_training_plan_versions.sql.
      to_regprocedure('public.valid_training_sessions(jsonb,date,date)'),
      -- Current recurring cap read is checked in rpc_security.sql.
      to_regprocedure('public.commit_verified_health(uuid,text,jsonb)'),
      to_regprocedure('public.owned_conversation_sources(uuid,uuid[])'),
      to_regprocedure('public.owned_digital_evidence()'),
      to_regprocedure('public.owned_report_sections(uuid[])'),
      to_regprocedure('public.owned_feedback_evaluations(uuid[])'),
      to_regprocedure('public.authorize_archive_download(text,uuid,uuid)'),
      to_regprocedure('public.owned_operations_queue(uuid)'),
      to_regprocedure('public.owned_overview_attention()'),
      to_regprocedure('public.owned_delivery_state()'),
      to_regprocedure('public.current_recurring_cap()'),
      -- AI-131 recorder is checked against its exact grants in ai131_radar_observations.sql.
      to_regprocedure('public.record_career_radar_observation(uuid,text,uuid,jsonb)'),
      -- AI-19's transition RPC is separately checked in rpc_security.sql.
      to_regprocedure('public.transition_ai14_contract_handoff(uuid,uuid,public.handoff_status,boolean)'),
      to_regprocedure('public.claim_job_queue_internal(text,integer,uuid)'),
      to_regprocedure('public.claim_job_queue_for_run(text,uuid)'),
      to_regprocedure('public.complete_job_queue(uuid,text,text,text)'),
      to_regprocedure('public.submit_workflow_job_response(uuid,text)'),
      to_regprocedure('public.complete_provider_queue_job(uuid,text,text,text)'),
      -- AI-16 governance RPCs are checked against their exact service_role
      -- grants by rpc_security.sql; the captured staging fingerprint predates them.
      to_regprocedure('public.record_prompt_evaluation(uuid,jsonb)'),
      to_regprocedure('public.transition_prompt_version(uuid,integer,integer,uuid,text,text)'),
      to_regprocedure('public.create_prompt_candidate(uuid,text,text,jsonb,text,integer,integer,jsonb)'),
      -- AI-44 canonical action RPCs are checked against their exact grants.
      to_regprocedure('public.lookup_canonical_action_execution(uuid,uuid,text,text)'),
      to_regprocedure('public.record_canonical_action_policy_decision(uuid,uuid,text,text,jsonb)'),
      to_regprocedure('public.claim_canonical_action_execution(uuid,uuid,text,text)'),
      to_regprocedure('public.complete_canonical_action_execution(uuid,uuid,text,text,uuid,jsonb)'),
      to_regprocedure('public.load_canonical_action_execution_request(uuid)'),
      to_regprocedure('public.load_prompt_promotion_target(uuid,integer)'),
      to_regprocedure('public.cancel_queued_action(uuid)'),
      to_regprocedure('public.request_canonical_action_reversal(uuid,text)'),
      to_regprocedure('public.sync_procurement_research_run_status()'),
      to_regprocedure('public.create_procurement_revision_request(uuid,uuid,text,numeric,text,integer,text,jsonb,uuid)'),
      to_regprocedure('public.commit_procurement_decision(uuid,uuid,integer,jsonb,jsonb)'),
      to_regprocedure('public.commit_instrumented_ai_procurement_report_with_queue(uuid,text,uuid,uuid,integer,jsonb,jsonb,text,text,text,text,text,jsonb,jsonb,jsonb,numeric,bigint,bigint,bigint,bigint,jsonb,jsonb)'),
      -- AI-99 conversation creation is checked exactly by rpc_security.sql.
      to_regprocedure('public.append_owned_web_message(uuid,uuid,jsonb,text)'),
      to_regprocedure('public.planner_inverse_snapshot(uuid,uuid)'),
      to_regprocedure('public.record_planner_evidence(uuid,uuid,uuid,text,text)'),
      to_regprocedure('public.planner_approval_expiry(uuid,uuid)'),
      to_regprocedure('public.record_worker_file_receipt(uuid,uuid,text)'),
      to_regprocedure('public.ingest_private_attachment(uuid,uuid,text,text,integer,text,text,text)'),
      to_regprocedure('public.worker_manifest_authority(uuid,uuid,uuid)'),
      to_regprocedure('public.commit_mailbox_history(uuid,uuid,text,text,timestamptz,jsonb)'),
      to_regprocedure('public.commit_worker_inventory(uuid,uuid,uuid,jsonb,text)'),
      to_regprocedure('public.conversation_unread(uuid,uuid,uuid[],uuid[])'),
      to_regprocedure('public.create_owned_conversation(uuid,public.conversation_origin_channel,text,text,uuid,text)'),
      -- AI-17 delegation and handoff ACLs are checked exactly by rpc_security.sql.
      to_regprocedure('public.create_inter_agent_request_run(jsonb,integer,text[],uuid)'),
      to_regprocedure('public.resume_inter_agent_source_run(uuid)'),
      to_regprocedure('public.complete_inter_agent_request(uuid,jsonb,text,timestamptz)'),
      to_regprocedure('public.finalize_inter_agent_destination_run()'),
      to_regprocedure('public.resume_waiting_inter_agent_source()'),
      to_regprocedure('public.expire_inter_agent_requests(integer)'),
      to_regprocedure('public.create_conversation_handoff(jsonb)'),
      to_regprocedure('public.resolve_conversation_handoff(uuid,uuid,text,text,uuid,timestamptz)'),
      -- AI-17 Planner provider settlement is checked against its exact service_role grant.
      to_regprocedure('public.complete_inter_agent_plan_with_queue(uuid,text,uuid,uuid,numeric,bigint,bigint,bigint,bigint,jsonb,jsonb)')
      ,to_regprocedure('public.set_worker_desired_state(uuid,text)')
    )
)
SELECT is(
  (SELECT md5(string_agg(object_name||'|'||grantee||'|'||privilege_type||'|'||is_grantable::text, E'\n' ORDER BY object_name,grantee,privilege_type,is_grantable)) FROM grants),
  -- AI-19 revokes the historical PUBLIC EXECUTE grant on
  -- record_conversation_handoff_event(); rpc_security.sql enforces its exact
  -- anon/authenticated/service_role false/false/false matrix.
  '3b93736e65c5dc3c06cf9df0d6a996ae',
  'local routine ACL tuples include AI20 reservation/pricing RPCs; canonical action RPCs are checked separately'
);

SELECT is(
  (SELECT md5(coalesce(string_agg(c.relname||'|'||CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE r.rolname END||'|'||a.privilege_type||'|'||a.is_grantable::text, E'\n' ORDER BY c.relname,a.grantee,a.privilege_type,a.is_grantable),''))
   FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('S',c.relowner))) a
   LEFT JOIN pg_roles r ON r.oid=a.grantee
   WHERE n.nspname='public' AND c.relkind='S'
     AND (a.grantee=0 OR r.rolname IN ('anon','authenticated','service_role'))),
  'd41d8cd98f00b204e9800998ecf8427e',
  'local sequences expose no application-role ACLs beyond staging'
);

SELECT ok(NOT EXISTS (
  SELECT 1 FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
  WHERE d.defaclrole='postgres'::regrole AND d.defaclnamespace='public'::regnamespace
    AND d.defaclobjtype='r' AND a.grantee='service_role'::regrole
    AND a.privilege_type IN ('INSERT','SELECT','UPDATE','DELETE')
), 'local table defaults do not add service-role DML');
SELECT ok(NOT EXISTS (
  SELECT 1 FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
  WHERE d.defaclrole='postgres'::regrole AND d.defaclnamespace='public'::regnamespace
    AND d.defaclobjtype='S' AND a.grantee='service_role'::regrole
), 'local sequence defaults do not add service-role privileges');
SELECT ok(NOT EXISTS (
  SELECT 1 FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
  WHERE d.defaclrole='postgres'::regrole AND d.defaclnamespace='public'::regnamespace
    AND d.defaclobjtype='f' AND a.grantee IN ('service_role'::regrole,'anon'::regrole,'authenticated'::regrole)
), 'local routine defaults match staging application-role restrictions');
SELECT is(
  (SELECT md5(string_agg(CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE gr.rolname END||'|'||a.privilege_type||'|'||a.is_grantable::text, E'\n' ORDER BY CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE gr.rolname END,a.privilege_type,a.is_grantable))
   FROM pg_default_acl d JOIN pg_namespace n ON n.oid=d.defaclnamespace
   CROSS JOIN LATERAL aclexplode(d.defaclacl) a LEFT JOIN pg_roles gr ON gr.oid=a.grantee
    WHERE d.defaclrole='postgres'::regrole AND n.nspname='public' AND d.defaclobjtype='r'
      AND a.privilege_type <> 'MAINTAIN'),
  '6ebeb55c6aabc710e4e98d8215e655ac',
  'local relation default ACL tuples match staging'
);
SELECT is(
  (SELECT md5(string_agg(CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE gr.rolname END||'|'||a.privilege_type||'|'||a.is_grantable::text, E'\n' ORDER BY CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE gr.rolname END,a.privilege_type,a.is_grantable))
   FROM pg_default_acl d JOIN pg_namespace n ON n.oid=d.defaclnamespace
   CROSS JOIN LATERAL aclexplode(d.defaclacl) a LEFT JOIN pg_roles gr ON gr.oid=a.grantee
   WHERE d.defaclrole='postgres'::regrole AND n.nspname='public' AND d.defaclobjtype='S'),
  '52231b6f1eb07ab59fd6027557e5049e',
  'local sequence default ACL tuples match staging'
);
SELECT is(
  (SELECT md5(string_agg(CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE gr.rolname END||'|'||a.privilege_type||'|'||a.is_grantable::text, E'\n' ORDER BY CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE gr.rolname END,a.privilege_type,a.is_grantable))
   FROM pg_default_acl d JOIN pg_namespace n ON n.oid=d.defaclnamespace
   CROSS JOIN LATERAL aclexplode(d.defaclacl) a LEFT JOIN pg_roles gr ON gr.oid=a.grantee
   WHERE d.defaclrole='postgres'::regrole AND n.nspname='public' AND d.defaclobjtype='f'),
  '888277534f75e5356d742bd57c7f4178',
  'local routine default ACL tuples match staging'
);
SELECT ok(NOT has_function_privilege('anon','public.normalize_mobile_active_calories_alias()','EXECUTE') AND NOT has_function_privilege('authenticated','public.normalize_mobile_active_calories_alias()','EXECUTE'), 'mobile normalization remains service-role-only locally');
SELECT ok(NOT has_function_privilege('service_role','public.mobile_adapter_validation_issues(text,text,jsonb)','EXECUTE') AND NOT has_function_privilege('service_role','public.mobile_is_valid_optional_offset_timestamp(text)','EXECUTE') AND NOT has_function_privilege('service_role','public.mobile_parse_offset_timestamp(text,boolean)','EXECUTE') AND NOT has_function_privilege('service_role','public.mobile_shortcut_numeric(jsonb,text)','EXECUTE') AND NOT has_function_privilege('service_role','public.mobile_typed_deduplication_key(text,timestamp with time zone,text)','EXECUTE'), 'private mobile helpers remain uncallable directly by service_role');

SELECT * FROM finish();
ROLLBACK;
