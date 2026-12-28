alter table public.notifications add column gmail_thread_id text;

create function public.acknowledge_gmail_delivery(
  p_notification_id uuid, p_worker_id text, p_message_id text, p_thread_id text
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  delivery public.notifications;
begin
  if p_message_id is null or p_message_id !~ '^[A-Za-z0-9_-]{1,255}$'
    or p_thread_id is null or p_thread_id !~ '^[A-Za-z0-9_-]{1,255}$' then
    raise exception 'invalid_gmail_receipt';
  end if;
  select * into delivery from public.notifications where id=p_notification_id for update;
  if delivery.status='sent' then
    if delivery.gmail_message_id=p_message_id and delivery.gmail_thread_id=p_thread_id then
      return;
    end if;
    raise exception 'gmail_receipt_conflict';
  end if;
  perform public.complete_notification_delivery(p_notification_id,p_worker_id,p_message_id,null);
  update public.notifications set gmail_thread_id=p_thread_id where id=p_notification_id;
end;
$$;
revoke all on function public.acknowledge_gmail_delivery(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.acknowledge_gmail_delivery(uuid,text,text,text) to service_role;
