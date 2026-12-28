create or replace function public.claim_notification_delivery(p_worker_id text, p_limit integer default 10)
returns setof public.notifications language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- A lost worker may already have submitted the message. Never resend blindly.
  update public.notifications set status='uncertain', lease_owner=null,
    lease_expires_at=null, last_error='gmail_delivery_unconfirmed'
    where status='sending' and lease_expires_at < now();
  return query with claimed as (
    select id from public.notifications
      where (status = 'queued' and available_at <= now())
      order by available_at, created_at for update skip locked limit greatest(1, least(p_limit, 20))
  ) update public.notifications n set status = 'sending', lease_owner = p_worker_id,
      lease_expires_at = now() + interval '5 minutes', attempt_count = n.attempt_count + 1
    from claimed where n.id = claimed.id returning n.*;
end; $$;

create or replace function public.complete_notification_delivery(p_notification_id uuid, p_worker_id text, p_gmail_message_id text default null, p_error text default null)
returns public.notifications language plpgsql security definer set search_path = public, pg_temp as $$
declare completed public.notifications;
begin
  select * into completed from public.notifications where id = p_notification_id and status = 'sending' and lease_owner = p_worker_id for update;
  if not found then raise exception 'notification_lease_not_owned'; end if;
  if p_gmail_message_id is not null then
    update public.notifications set status = 'sent', sent_at = now(), gmail_message_id = p_gmail_message_id, lease_owner = null, lease_expires_at = null, last_error = null where id = p_notification_id returning * into completed;
  elsif p_error is null or p_error !~ '^(gmail_send_4[0-9]{2}|notification_(recipient_forbidden|context_invalid|sensitive_content|sources_invalid|reply_invalid))$'
        or p_error = 'gmail_send_408' then
    update public.notifications set status='uncertain', lease_owner=null, lease_expires_at=null,
      last_error='gmail_delivery_unconfirmed' where id=p_notification_id returning * into completed;
  elsif completed.attempt_count >= 3 then
    update public.notifications set status = 'dead_letter', lease_owner = null, lease_expires_at = null, last_error = p_error where id = p_notification_id returning * into completed;
  else
    update public.notifications set status = 'queued', available_at = now() + make_interval(secs => least(3600, 2 ^ completed.attempt_count) + floor(random() * 30)::int), lease_owner = null, lease_expires_at = null, last_error = p_error where id = p_notification_id returning * into completed;
  end if;
  return completed;
end; $$;
