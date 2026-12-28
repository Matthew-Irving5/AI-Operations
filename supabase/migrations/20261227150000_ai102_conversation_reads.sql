-- Record exactly what the owner saw. An arriving message cannot be swept
-- into a time-based checkpoint, even if its created_at ties an older row.
create table public.conversation_read_receipts (
  user_id uuid not null,
  conversation_id uuid not null,
  item_kind text not null check (item_kind in ('message','attention')),
  item_id uuid not null,
  read_at timestamptz not null default now(),
  primary key (user_id,conversation_id,item_kind,item_id),
  foreign key (conversation_id,user_id) references public.conversations(id,user_id) on delete cascade
);
alter table public.conversation_read_receipts enable row level security;
create policy deny_direct_read_receipts on public.conversation_read_receipts
  for all to public using(false) with check(false);
revoke all on public.conversation_read_receipts from public, anon, authenticated, service_role;

create function public.conversation_unread(
  p_user_id uuid,p_conversation_id uuid,p_seen_messages uuid[],p_seen_attention uuid[]
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
  if p_seen_messages is null or p_seen_attention is null
     or cardinality(p_seen_messages)+cardinality(p_seen_attention)>100 then
    raise exception using errcode='22023',message='invalid_checkpoint';
  end if;
  perform 1 from public.conversations c join public.app_users u on u.id=c.user_id and u.is_allowed
    where c.id=p_conversation_id and c.user_id=p_user_id;
  if not found then raise exception using errcode='42501',message='conversation_owner_not_allowed'; end if;

  -- A read receipt never approves an action or acknowledges a required alert.
  insert into public.conversation_read_receipts(user_id,conversation_id,item_kind,item_id)
    select p_user_id,p_conversation_id,'message',id from public.conversation_messages
    where conversation_id=p_conversation_id and user_id=p_user_id and id=any(p_seen_messages)
      and sender_kind='manager' and direction='outbound' and channel in ('web_chat','gmail')
      and processing_status not in ('ignored','failed')
    union all
    select p_user_id,p_conversation_id,'attention',id from public.attention_items
    where source_conversation_id=p_conversation_id and user_id=p_user_id and id=any(p_seen_attention)
      and (acknowledgement_required or nullif(btrim(recommended_action),'') is not null)
    on conflict do nothing;

  with candidates as (
    select 'message' as kind,id,created_at from public.conversation_messages
    where user_id=p_user_id and conversation_id=p_conversation_id
      and sender_kind='manager' and direction='outbound' and channel in ('web_chat','gmail')
      and processing_status not in ('ignored','failed')
    union all
    select 'attention',id,created_at from public.attention_items
    where user_id=p_user_id and source_conversation_id=p_conversation_id
      and (acknowledgement_required or nullif(btrim(recommended_action),'') is not null)
      and status not in ('dismissed','resolved','expired') and (expires_at is null or expires_at>now())
  ), unread as (
    select c.*,count(*) over() as total from candidates c
    where not exists(select 1 from public.conversation_read_receipts r
      where r.user_id=p_user_id and r.conversation_id=p_conversation_id and r.item_kind=c.kind and r.item_id=c.id)
    order by created_at,id,kind limit 100
  )
  select jsonb_build_object('count',coalesce(max(total),0),'items',coalesce(
    jsonb_agg(jsonb_build_object('kind',kind,'id',id) order by created_at,id,kind),'[]'::jsonb))
  into result from unread;
  return result;
end;
$$;
revoke all on function public.conversation_unread(uuid,uuid,uuid[],uuid[]) from public,anon,authenticated;
grant execute on function public.conversation_unread(uuid,uuid,uuid[],uuid[]) to service_role;
