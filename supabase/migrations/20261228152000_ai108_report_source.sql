create or replace function public.bind_notification_context()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare
  ctx jsonb := new.delivery_context;
  parent public.conversation_messages%rowtype;
  source_id uuid;
  source_key text;
begin
  if tg_op='UPDATE' then
    if new.delivery_context is distinct from old.delivery_context or new.user_id is distinct from old.user_id then
      raise exception using errcode='23514',message='notification_context_immutable';
    end if;
    return new;
  end if;
  -- Both workflow commit paths use this canonical dedupe key. Bind only an
  -- unambiguous report owned by the same account, then validate as usual.
  if ctx='{}' and new.type in ('report','exception')
     and new.dedupe_key ~ '^workflow-report:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    select jsonb_build_object('runId',r.run_id,'reportId',r.id) into strict ctx
    from public.reports r where r.user_id=new.user_id
      and r.run_id=split_part(new.dedupe_key,':',2)::uuid;
    new.delivery_context := ctx;
  end if;
  if ctx='{}' then return new; end if;
  if jsonb_typeof(ctx) is distinct from 'object' then
    raise exception using errcode='22023',message='invalid_notification_context';
  end if;
  for source_key in select jsonb_object_keys(ctx) loop
    if jsonb_typeof(ctx->source_key)<>'string' or source_key not in
        ('conversationId','reportId','actionId','runId','replyMessageId') then
      raise exception using errcode='22023',message='invalid_notification_context';
    end if;
    source_id := (ctx->>source_key)::uuid;
    case source_key
      when 'conversationId' then perform 1 from public.conversations where id=source_id and user_id=new.user_id;
      when 'reportId' then perform 1 from public.reports where id=source_id and user_id=new.user_id;
      when 'actionId' then perform 1 from public.actions where id=source_id and user_id=new.user_id;
      when 'runId' then perform 1 from public.workflow_runs where id=source_id and user_id=new.user_id;
      when 'replyMessageId' then
        select * into parent from public.conversation_messages
          where id=source_id and user_id=new.user_id and conversation_id=(ctx->>'conversationId')::uuid
            and channel='gmail' and direction='inbound' and sender_kind='user' and authority='verified_user'
            and gmail_thread_id is not null and gmail_rfc_message_id is not null;
    end case;
    if not found then
      raise exception using errcode='23503',message='notification_source_not_owned';
    end if;
  end loop;
  if parent.id is not null then
    new.delivery_context := ctx || jsonb_build_object('reply',jsonb_build_object(
      'threadId',parent.gmail_thread_id,'inReplyTo',parent.gmail_rfc_message_id,
      'references',parent.message_references));
  end if;
  return new;
end;
$$;
