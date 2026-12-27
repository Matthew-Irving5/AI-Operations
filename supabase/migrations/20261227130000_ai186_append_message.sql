-- The verified web principal supplies text. Only a trusted internal caller may
-- supply a stored body reference and its digest instead of inline content.
create function public.append_owned_web_message(
  p_user_id uuid, p_conversation_id uuid, p_message jsonb, p_deduplication_key text
) returns table(message_id uuid, duplicate boolean)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_status public.conversation_status;
  v_previous public.conversation_messages%rowtype;
  v_text text := p_message->>'body_text';
  v_ref text := p_message->>'body_reference';
  v_hash text := p_message->>'body_sha256';
  v_type text := p_message->>'semantic_type';
  v_correlation uuid;
begin
  if jsonb_typeof(p_message) is distinct from 'object'
     or p_deduplication_key is null or length(p_deduplication_key) not between 8 and 255
     or btrim(p_deduplication_key) <> p_deduplication_key then
    raise exception using errcode='22023', message='invalid_message_input';
  end if;
  if p_message - array['body_text','body_reference','body_sha256','semantic_type','correlation_id'] <> '{}'
     or exists(select 1 from jsonb_each(p_message) where jsonb_typeof(value) <> 'string')
     or num_nonnulls(v_text,v_ref) <> 1
     or v_text !~ '[^[:space:]]'
     or (v_ref is not null and (length(v_ref) not between 1 and 1000 or v_ref !~ '[^[:space:]]'))
     or v_hash is null or v_hash !~ '^[a-f0-9]{64}$'
     or (v_text is not null and encode(sha256(convert_to(v_text,'UTF8')),'hex') <> v_hash)
     or v_type is null or v_type not in ('statement','request','command','correction','cancellation','clarification','response')
     or coalesce(p_message->>'correlation_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    raise exception using errcode='22023', message='invalid_message_input';
  end if;
  v_correlation := (p_message->>'correlation_id')::uuid;

  select c.status into v_status from public.conversations c
    join public.app_users u on u.id=c.user_id and u.is_allowed
    where c.id=p_conversation_id and c.user_id=p_user_id for update of c;
  if not found then
    raise exception using errcode='42501', message='conversation_owner_not_allowed';
  end if;
  if v_status <> 'open' then
    raise exception using errcode='55000', message='conversation_not_open';
  end if;

  select * into v_previous from public.conversation_messages
    where conversation_id=p_conversation_id and deduplication_key=p_deduplication_key;
  if found then
    if row(v_previous.channel,v_previous.sender_kind,v_previous.direction,v_previous.body_text,
           v_previous.body_reference,v_previous.body_sha256,v_previous.semantic_type,v_previous.correlation_id)
       is distinct from row('web_chat'::public.conversation_channel,'user'::public.conversation_sender_kind,
           'inbound'::text,v_text,v_ref,v_hash,v_type,v_correlation) then
      raise exception using errcode='23505', message='message_replay_conflict';
    end if;
    return query select v_previous.id, true;
    return;
  end if;

  -- The existing conversation_message_last_message trigger updates the timeline atomically.
  return query insert into public.conversation_messages(
    user_id,conversation_id,channel,direction,sender_kind,authority,processing_status,
    body_text,body_reference,body_sha256,semantic_type,correlation_id,deduplication_key
  ) values (
    p_user_id,p_conversation_id,'web_chat','inbound','user','verified_user','received',
    v_text,v_ref,v_hash,v_type,v_correlation,p_deduplication_key
  ) returning id, false;
end;
$$;
revoke all on function public.append_owned_web_message(uuid,uuid,jsonb,text) from public, anon, authenticated;
grant execute on function public.append_owned_web_message(uuid,uuid,jsonb,text) to service_role;
