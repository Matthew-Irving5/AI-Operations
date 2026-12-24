-- The caller must already have verified the web identity or Gmail mailbox.
-- This service-only boundary owns conversation and participant persistence.
create function public.create_owned_conversation(
  p_user_id uuid,
  p_originating_channel public.conversation_origin_channel,
  p_manager_code text,
  p_subject text,
  p_correlation_id uuid,
  p_gmail_thread_id text default null
)
returns table(conversation_id uuid, created boolean)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_existing public.conversations%rowtype;
begin
  if p_user_id is null or p_originating_channel is null or p_correlation_id is null
     or p_subject is null or length(p_subject) > 998 or length(btrim(p_subject)) = 0
     or (p_gmail_thread_id is not null and
         (p_originating_channel <> 'gmail' or length(p_gmail_thread_id) > 255
          or length(btrim(p_gmail_thread_id)) = 0)) then
    raise exception using errcode='22023', message='invalid_conversation_input';
  end if;
  if not exists(select 1 from public.app_users where id=p_user_id and is_allowed) then
    raise exception using errcode='42501', message='conversation_owner_not_allowed';
  end if;
  if p_manager_code is null or not exists(select 1 from public.managers where code=p_manager_code) then
    raise exception using errcode='22023', message='conversation_manager_not_found';
  end if;

  insert into public.conversations(
    user_id, originating_channel, originating_manager_code, current_manager_code,
    subject, gmail_thread_id, correlation_id
  ) values (
    p_user_id, p_originating_channel, p_manager_code, p_manager_code,
    p_subject, p_gmail_thread_id, p_correlation_id
  )
  on conflict (user_id, gmail_thread_id) where gmail_thread_id is not null do nothing
  returning id into v_id;

  if v_id is null then
    select * into strict v_existing from public.conversations
    where user_id=p_user_id and gmail_thread_id=p_gmail_thread_id
    for update;
    if v_existing.originating_channel is distinct from p_originating_channel
       or v_existing.originating_manager_code is distinct from p_manager_code
       or v_existing.subject is distinct from p_subject
       or v_existing.correlation_id is distinct from p_correlation_id then
      raise exception using errcode='23505', message='conversation_replay_conflict';
    end if;
    if not exists(select 1 from public.conversation_participants cp
        where cp.conversation_id=v_existing.id and cp.user_id=p_user_id
          and cp.kind='user' and cp.role='owner')
       or not exists(select 1 from public.conversation_participants cp
        where cp.conversation_id=v_existing.id and cp.user_id=p_user_id and cp.kind='manager'
          and cp.manager_code=p_manager_code and cp.role='member') then
      raise exception using errcode='23514', message='conversation_participants_incomplete';
    end if;
    return query select v_existing.id, false;
    return;
  end if;

  insert into public.conversation_participants(conversation_id,user_id,kind,role)
  values(v_id,p_user_id,'user','owner');
  insert into public.conversation_participants(conversation_id,user_id,kind,manager_code,role)
  values(v_id,p_user_id,'manager',p_manager_code,'member');
  return query select v_id, true;
end;
$$;

revoke all on function public.create_owned_conversation(uuid,public.conversation_origin_channel,text,text,uuid,text)
  from public, anon, authenticated, service_role;
grant execute on function public.create_owned_conversation(uuid,public.conversation_origin_channel,text,text,uuid,text)
  to service_role;
