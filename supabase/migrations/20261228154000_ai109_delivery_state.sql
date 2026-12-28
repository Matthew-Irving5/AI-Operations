-- Read only delivery metadata. Never return body, headers, errors or recipient.
create function public.owned_delivery_state()
returns table (
  notification_id uuid, owner_id uuid, delivery_status text, recorded_at timestamptz,
  sent_at timestamptz, provider_message_id text, provider_thread_id text,
  conversation_id uuid, report_id uuid, action_id uuid, run_id uuid
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.is_allowed_aal2() is not true then
    raise exception 'fresh_mfa_required' using errcode = '42501';
  end if;
  return query
    select n.id, n.user_id, n.status, n.created_at, n.sent_at,
      n.gmail_message_id, n.gmail_thread_id,
      (n.delivery_context->>'conversationId')::uuid,
      (n.delivery_context->>'reportId')::uuid,
      (n.delivery_context->>'actionId')::uuid,
      (n.delivery_context->>'runId')::uuid
    from public.notifications n where n.user_id=auth.uid()
    order by n.created_at desc, n.id desc limit 100;
end;
$$;
revoke all on function public.owned_delivery_state() from public, anon, service_role;
grant execute on function public.owned_delivery_state() to authenticated;
