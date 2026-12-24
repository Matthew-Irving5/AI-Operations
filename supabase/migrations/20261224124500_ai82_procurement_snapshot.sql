create or replace function public.commit_procurement_decision(
  p_run_id uuid,
  p_report_id uuid,
  p_search_calls integer,
  p_decision jsonb,
  p_sources jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  research public.on_demand_research_runs;
  v1 boolean := coalesce(p_decision->'version'='1'::jsonb,false);
  recommendations jsonb := p_decision->'recommendations';
  source_rows jsonb := p_sources;
  source_count integer;
  recommendation_count integer;
begin
  if p_search_calls is null or (p_decision ? 'version' and not v1) or p_search_calls < 1 or p_search_calls > 20 or
    jsonb_typeof(p_decision) is distinct from 'object' or
    jsonb_typeof(p_decision -> 'candidates') is distinct from 'array' or
    (not v1 and jsonb_array_length(p_decision -> 'candidates') > 10) or
    (not v1 and jsonb_typeof(recommendations) is distinct from 'array') or
    jsonb_typeof(p_sources) is distinct from 'array' or
    jsonb_array_length(p_sources) > 100 then
    raise exception 'invalid_procurement_decision';
  end if;
  select * into research from public.on_demand_research_runs
    where workflow_run_id = p_run_id for update;
  if not found or research.manager_code <> 'procurement' then
    raise exception 'procurement_research_run_not_found';
  end if;
  if not exists (
    select 1 from public.reports report
    join public.workflow_runs run on run.id = report.run_id
    where report.id = p_report_id and report.run_id = p_run_id
      and report.user_id = research.user_id and run.user_id = research.user_id
      and report.status = 'validated'
  ) then raise exception 'procurement_report_mismatch'; end if;
  if v1 then
    if p_decision - array['version','request','candidates','rationale','results','selectedCandidateId','bestValueCandidateId','rankingReasons','correlationId','provenance'] <> '{}'::jsonb
       or p_decision->'request' is distinct from research.request
       or p_decision->'provenance' is distinct from p_sources
       or jsonb_array_length(p_sources) = 0
       or not exists (select from public.workflow_runs where id=p_run_id
         and correlation_id::text=p_decision->>'correlationId')
       or jsonb_typeof(p_decision->'results') is distinct from 'array'
       or jsonb_array_length(p_decision->'results') <> jsonb_array_length(p_decision->'candidates')
       or jsonb_array_length(p_decision->'candidates') not between 1 and 20
       or exists (select from jsonb_array_elements(p_sources) s
         where nullif(s->>'retrievedAt','') is null or nullif(s->>'id','') is null)
    then raise exception 'invalid_procurement_snapshot'; end if;

    select jsonb_agg(jsonb_build_object(
      'candidate_id', c->>'id', 'title', c->>'title',
      'recommendation_kind', case
        when r->>'status'='excluded' then 'excluded'
        when c->>'id'=p_decision->>'selectedCandidateId' then 'best_overall'
        when c->>'id'=p_decision->>'bestValueCandidateId' then 'best_value'
        else 'comparison' end,
      'decision_rank',r->'rank','total_cost_minor',r->'totalCostMinor',
      'currency',research.request->>'currency','compliance_passed',r->>'status'='eligible',
      'warranty_summary',c->>'warrantySummary','returns_summary',c->>'returnsSummary',
      'uncertainty',r->>'exclusionReasons','citations',c#>'{offer,sourceUrls}','details',r
    )) into recommendations
    from jsonb_array_elements(p_decision->'candidates') c
    join jsonb_array_elements(p_decision->'results') r on r->>'candidateId'=c->>'id'
    where r->>'status' in ('eligible','excluded','unresolved')
      and c#>>'{offer,currency}'=research.request->>'currency';
    if jsonb_array_length(recommendations) is distinct from jsonb_array_length(p_decision->'candidates')
       or exists (select from jsonb_array_elements_text(jsonb_build_array(
         p_decision->'selectedCandidateId',p_decision->'bestValueCandidateId')) choice(id)
         where choice.id is not null and not exists (
           select from jsonb_array_elements(recommendations) item
           where item->>'candidate_id'=choice.id and item->>'compliance_passed'='true'))
    then raise exception 'invalid_procurement_selection'; end if;
    select jsonb_agg(jsonb_build_object('title',left(s->>'url',300),'source_url',s->>'url',
      'retrieved_at',s->>'retrievedAt','source_quality','unreviewed','citation_text',s->>'id'))
      into source_rows from jsonb_array_elements(p_sources) s;
  end if;
  if research.decision_record is not null then
    if research.report_id <> p_report_id or research.decision_record is distinct from p_decision
      or research.searches_used <> p_search_calls then
      raise exception 'procurement_decision_idempotency_conflict';
    end if;
    return research.id;
  end if;
  if research.search_limit < p_search_calls then raise exception 'procurement_search_ceiling_exceeded'; end if;

  insert into public.research_sources(
    user_id, domain_area, title, source_url, retrieved_at, source_quality, citation_text
  )
  select research.user_id, 'procurement', source.title, source.source_url, case when v1 then source.retrieved_at else now() end,
    source.source_quality, source.citation_text
  from jsonb_to_recordset(source_rows) as source(
    title text, source_url text, retrieved_at timestamptz, source_quality text, citation_text text
  )
  where source.title is not null and length(source.title) between 1 and 300
    and source.source_url like 'https://%'
    and source.source_quality in ('primary','secondary','unreviewed')
    and source.citation_text is not null and length(source.citation_text) between 1 and 1000;
  get diagnostics source_count = row_count;
  if source_count <> jsonb_array_length(p_sources) then raise exception 'procurement_sources_invalid'; end if;

  insert into public.procurement_recommendations(
    user_id, research_run_id, recommendation_kind, candidate_id, decision_rank,
    title, total_cost_minor, currency, compliance_passed, warranty_summary,
    returns_summary, uncertainty, citations, details
  )
  select research.user_id, research.id, item.recommendation_kind, item.candidate_id,
    item.decision_rank, item.title, item.total_cost_minor, item.currency,
    item.compliance_passed, item.warranty_summary, item.returns_summary,
    item.uncertainty, item.citations, item.details
  from jsonb_to_recordset(recommendations) as item(
    recommendation_kind text, candidate_id text, decision_rank integer, title text,
    total_cost_minor bigint, currency text, compliance_passed boolean,
    warranty_summary text, returns_summary text, uncertainty text,
    citations jsonb, details jsonb
  )
  where item.recommendation_kind in ('best_overall','best_value','premium','excluded','comparison')
    and item.candidate_id ~ '^[a-z0-9][a-z0-9_-]{0,63}$'
    and length(item.title) between 1 and 300
    and item.currency ~ '^[A-Z]{3}$'
    and jsonb_typeof(item.citations) = 'array'
    and jsonb_typeof(item.details) = 'object';
  get diagnostics recommendation_count = row_count;
  if recommendation_count <> jsonb_array_length(recommendations) then
    raise exception 'procurement_recommendations_invalid';
  end if;

  update public.on_demand_research_runs set
    report_id = p_report_id, searches_used = p_search_calls,
    decision_record = p_decision, status = 'complete', completed_at = now()
  where id = research.id;
  return research.id;
end; $$;
revoke all on function public.commit_procurement_decision(uuid,uuid,integer,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.commit_procurement_decision(uuid,uuid,integer,jsonb,jsonb) to service_role;
