-- Trusted ingest supplies only verified, authored mail. A cursor and its messages commit together.
create or replace function public.commit_mailbox_history(p_user_id uuid,p_connection_id uuid,
  p_previous text,p_next text,p_watch_expires_at timestamptz,p_messages jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  prior text;
  msg jsonb;
  thread uuid;
  msg_id uuid;
  manager text;
  command_id uuid;
  run_id uuid;
  correlation uuid;
  digest text;
  inserted integer := 0;
  previous public.conversation_messages;
begin
  perform 1 from public.connections c join public.app_users u on u.id=c.user_id
   where c.id=p_connection_id and c.user_id=p_user_id and u.is_allowed
     and c.provider='google' and c.status='connected' and c.sync_enabled
     and c.account_role in ('ai_operations_mailbox','ai_operations_mailbox_staging')
     and 'https://www.googleapis.com/auth/gmail.readonly'=any(c.scopes)
   for update of c;
  if not found then raise exception 'mailbox_unavailable'; end if;
  select cursor into prior from public.integration_cursors
    where connection_id=p_connection_id and user_id=p_user_id and resource_type='gmail_history' and resource_id='INBOX';
  if prior is distinct from p_previous then raise exception 'mailbox_cursor_conflict'; end if;
  if p_next is null or p_next !~ '^[1-9][0-9]{0,19}$' or p_next::numeric < prior::numeric
     or p_watch_expires_at is null or not isfinite(p_watch_expires_at)
     or jsonb_typeof(p_messages) is distinct from 'array' or jsonb_array_length(p_messages)>50 then
    raise exception 'mailbox_batch_invalid';
  end if;
  for msg in select value from jsonb_array_elements(p_messages) loop
    if jsonb_typeof(msg) is distinct from 'object'
      or not msg ?& array['gmailMessageId','gmailThreadId','rfcMessageId','body','receivedAt','correlationId']
      or exists(select from jsonb_each(msg) where jsonb_typeof(value)<>'string')
      or msg->>'gmailMessageId' !~ '^[A-Za-z0-9_-]{1,255}$'
      or msg->>'gmailThreadId' !~ '^[A-Za-z0-9_-]{1,255}$'
      or length(msg->>'rfcMessageId') not between 3 and 998
      or length(btrim(msg->>'body')) not between 1 and 100000
      or not isfinite((msg->>'receivedAt')::timestamptz) then raise exception 'mailbox_message_invalid'; end if;
    perform pg_advisory_xact_lock(hashtextextended(p_user_id::text||(msg->>'gmailMessageId'),0));
    digest:=encode(sha256(convert_to(msg->>'body','UTF8')),'hex');
    select * into previous from public.conversation_messages
      where user_id=p_user_id and gmail_message_id=msg->>'gmailMessageId';
    if found then
      if previous.gmail_thread_id is distinct from msg->>'gmailThreadId'
        or previous.body_sha256 is distinct from digest
        or previous.gmail_rfc_message_id is distinct from msg->>'rfcMessageId' then
        raise exception 'mailbox_message_conflict';
      end if;
      continue;
    end if;
    correlation:=(msg->>'correlationId')::uuid;
    select id into thread from public.conversations where user_id=p_user_id
      and gmail_thread_id=msg->>'gmailThreadId' for update;
    if thread is null then
      manager:=case when msg->>'manager' in ('finance','health','career','digital_estate','travel','procurement','systems')
        then msg->>'manager' else 'personal' end;
      select conversation_id into thread from public.create_owned_conversation(
        p_user_id,'gmail',manager,'Gmail conversation',correlation,msg->>'gmailThreadId');
    end if;
    select c.current_manager_code into strict manager from public.conversations c
      where c.user_id=p_user_id and c.id=thread for update;
    insert into public.conversation_messages(user_id,conversation_id,channel,direction,sender_kind,
      authority,processing_status,body_text,body_sha256,semantic_type,correlation_id,deduplication_key,
      gmail_message_id,gmail_thread_id,gmail_rfc_message_id,provider_received_at)
    values(p_user_id,thread,'gmail','inbound','user','verified_user','received',
      msg->>'body',digest,'request',correlation,'gmail:'||(msg->>'gmailMessageId'),
      msg->>'gmailMessageId',msg->>'gmailThreadId',msg->>'rfcMessageId',(msg->>'receivedAt')::timestamptz)
      returning id into msg_id;

    -- Request interpretation only. Never grant the body a provider or worker capability.
    -- The run link stays null until dispatch when no matching owned run exists yet.
    select w.id into run_id from public.workflow_runs w
      join public.workflow_definitions d on d.id=w.workflow_definition_id
      join public.managers m on m.id=d.manager_id and m.code=manager
      where w.user_id=p_user_id and w.correlation_id=correlation
      order by w.requested_at,w.id limit 1;
    insert into public.execution_requests(user_id,workflow_run_id,conversation_id,source_message_id,
      interpreting_manager_code,authority,channel,command_type,intent,typed_parameters,
      target_type,target_reference,scope,mechanism,required_capability,correlation_id,idempotency_key)
    values(p_user_id,run_id,thread,msg_id,manager,'verified_user','gmail','interpret_gmail_request',
      'Interpret verified inbound message',jsonb_build_object('messageId',msg_id),
      'conversation_message',msg_id::text,thread::text,'internal','execution_request_queue',
      correlation,'gmail:'||(msg->>'gmailMessageId')) returning id into command_id;
    update public.execution_requests set status='routed' where id=command_id;
    update public.execution_requests set status='queued' where id=command_id;
    inserted:=inserted+1;
  end loop;
  insert into public.integration_cursors(user_id,connection_id,resource_type,resource_id,cursor)
    values (p_user_id,p_connection_id,'gmail_history','INBOX',p_next),
           (p_user_id,p_connection_id,'gmail_watch_expiry','INBOX',p_watch_expires_at::text)
    on conflict(connection_id,resource_type,resource_id) do update set cursor=excluded.cursor,updated_at=now();
  return inserted;
end;
$$;
revoke all on function public.commit_mailbox_history(uuid,uuid,text,text,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.commit_mailbox_history(uuid,uuid,text,text,timestamptz,jsonb) to service_role;
