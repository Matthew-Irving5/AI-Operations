-- Expose only the signed-in owner's actionable summaries, never raw evidence.
create function public.owned_overview_attention()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare owner_id uuid:=auth.uid();
begin
 if owner_id is null or public.is_allowed_aal2() is not true then
   raise exception 'fresh_mfa_required' using errcode='42501';
 end if;
 return jsonb_build_object('userId',owner_id,'items',coalesce((
   select jsonb_agg(to_jsonb(item) order by priority,deadline_at,deduplication_key)
   from (
     select user_id,deduplication_key,finding,priority,status,deadline_at,expires_at,
       source_run_id,source_conversation_id,recommended_action,source_manager_code
     from public.attention_items
     where user_id=owner_id and acknowledged_at is null and resolved_at is null
       and status in ('new','queued_for_planner','sent_immediately')
       and (expires_at is null or expires_at>now())
     order by priority,deadline_at,deduplication_key limit 101
   ) item
 ),'[]'::jsonb));
end $$;
revoke all on function public.owned_overview_attention() from public,anon,service_role;
grant execute on function public.owned_overview_attention() to authenticated;
