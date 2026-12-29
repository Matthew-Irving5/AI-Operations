-- No table grants. Project evidence only through the owner's visible context.
create function public.owned_conversation_sources(p_thread uuid, p_ids uuid[])
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or public.is_allowed_aal2() is not true then
    raise exception 'Owner MFA required' using errcode='42501';
  end if;
  if cardinality(p_ids)>1000 then raise exception 'Too many sources' using errcode='22023'; end if;
  return query
    select jsonb_build_object('id',e.id,'title',e.title,'workflow_run_id',w.id,
      'source_type',e.source_type,'source_url',case when e.source_type='external_url'
        and e.source_url ~ '^https://[^/@?#]+(/[^?#]*)?$' then e.source_url end)
    from public.evidence_references e
    left join public.workflow_runs w on w.id=e.workflow_run_id and w.user_id=auth.uid()
    where e.user_id=auth.uid() and e.id=any(p_ids) and exists (
      select 1 from public.conversation_entity_links l
      join public.conversations c on c.id=l.conversation_id and c.user_id=auth.uid()
      join public.conversation_messages m on m.id=l.message_id and m.conversation_id=c.id and m.user_id=c.user_id
      where l.user_id=c.user_id and c.id=p_thread and l.entity_type='evidence_reference' and l.entity_id=e.id
    );
end;
$$;
revoke all on function public.owned_conversation_sources(uuid,uuid[]) from public,anon,service_role;
grant execute on function public.owned_conversation_sources(uuid,uuid[]) to authenticated;

create function public.owned_report_sections(p_reports uuid[])
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or public.is_allowed_aal2() is not true then
    raise exception 'Owner MFA required' using errcode='42501';
  end if;
  if cardinality(p_reports)>50 then raise exception 'Too many reports' using errcode='22023'; end if;
  return query
    select jsonb_build_object('id',s.id,'report_id',s.report_id,'title',s.title,
      'content',s.content,'display_order',s.display_order,'sources',coalesce((
        select jsonb_agg(jsonb_build_object('id',e.id,'user_id',e.user_id,'title',e.title,
          'source_type',e.source_type,'source_url',e.source_url,'expires_at',e.expires_at) order by e.id)
        from public.evidence_links l
        join public.evidence_references e on e.id=l.evidence_reference_id and e.user_id=l.user_id
        where l.user_id=r.user_id and l.entity_type='report_section' and l.entity_id=s.id
          and l.relation='supports' and e.source_type='external_url'
          and e.source_url ~ '^https://[^/@?#]+(/[^?#]*)?$'
      ),'[]'::jsonb))
    from public.reports r join public.report_sections s on s.report_id=r.id
    where r.user_id=auth.uid() and r.id=any(p_reports)
    order by s.display_order,s.id;
end;
$$;
revoke all on function public.owned_report_sections(uuid[]) from public,anon,service_role;
grant execute on function public.owned_report_sections(uuid[]) to authenticated;
