-- Only expose boolean results for versions actually called by an owned feedback run.
create or replace function public.owned_feedback_evaluations(p_feedback_ids uuid[])
returns table(feedback_id uuid, passed boolean)
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or public.is_allowed_aal2() is not true then
    raise exception 'Owner MFA required' using errcode='42501';
  end if;
  if cardinality(p_feedback_ids) > 50 then
    raise exception 'At most 50 feedback IDs' using errcode='22023';
  end if;
  return query
    select distinct f.id, (p.evaluation_result->>'passed')::boolean
    from public.feedback f
    join public.reports r on r.id=f.report_id and r.user_id=f.user_id
    join public.workflow_runs w on w.id=r.run_id and w.user_id=f.user_id
    join public.ai_calls c on c.run_id=w.id and c.user_id=f.user_id
    join public.prompt_versions p on p.id=c.prompt_version_id
    where f.user_id=auth.uid() and f.id=any(p_feedback_ids)
      and jsonb_typeof(p.evaluation_result->'passed')='boolean';
end;
$$;
revoke all on function public.owned_feedback_evaluations(uuid[]) from public,anon,service_role;
grant execute on function public.owned_feedback_evaluations(uuid[]) to authenticated;
