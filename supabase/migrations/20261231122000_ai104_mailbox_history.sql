-- Trusted ingest supplies only verified, authored mail. A cursor and its messages commit together.
create function public.commit_mailbox_history(p_user_id uuid,p_connection_id uuid,
  p_previous text,p_next text,p_watch_expires_at timestamptz,p_messages jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  prior text;
  msg jsonb;
  thread uuid;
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
      select conversation_id into thread from public.create_owned_conversation(
        p_user_id,'gmail','personal','Gmail conversation',correlation,msg->>'gmailThreadId');
    end if;
    -- The canonical received row is the inbox for routing. No second message or command queue.
    insert into public.conversation_messages(user_id,conversation_id,channel,direction,sender_kind,
      authority,processing_status,body_text,body_sha256,semantic_type,correlation_id,deduplication_key,
      gmail_message_id,gmail_thread_id,gmail_rfc_message_id,provider_received_at)
    values(p_user_id,thread,'gmail','inbound','user','verified_user','received',
      msg->>'body',digest,'request',correlation,'gmail:'||(msg->>'gmailMessageId'),
      msg->>'gmailMessageId',msg->>'gmailThreadId',msg->>'rfcMessageId',(msg->>'receivedAt')::timestamptz);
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
