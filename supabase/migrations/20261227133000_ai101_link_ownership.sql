-- The original nullable message key does not cover conversation-wide links.
create unique index conversation_wide_entity_link_identity
  on public.conversation_entity_links(conversation_id,entity_type,entity_id,relation)
  where message_id is null and entity_type in ('workflow_run','report','action','evidence_reference');

create function public.enforce_conversation_link_owner()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.message_id is not null then
    perform 1 from public.conversation_messages
      where id=new.message_id and user_id=new.user_id and conversation_id=new.conversation_id
      for key share;
    if not found then
      raise exception using errcode='23503',message='conversation_message_not_owned';
    end if;
  end if;
  case new.entity_type
    when 'workflow_run' then
      perform 1 from public.workflow_runs where id=new.entity_id and user_id=new.user_id for key share;
    when 'report' then
      perform 1 from public.reports where id=new.entity_id and user_id=new.user_id for key share;
    when 'action' then
      perform 1 from public.actions where id=new.entity_id and user_id=new.user_id for key share;
    when 'evidence_reference' then
      perform 1 from public.evidence_references where id=new.entity_id and user_id=new.user_id for key share;
    else
      return new;
  end case;
  if not found then
    raise exception using errcode='23503',message='conversation_target_not_owned';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_conversation_link_owner() from public,anon,authenticated,service_role;
create trigger enforce_conversation_link_owner before insert or update on public.conversation_entity_links
  for each row execute function public.enforce_conversation_link_owner();
