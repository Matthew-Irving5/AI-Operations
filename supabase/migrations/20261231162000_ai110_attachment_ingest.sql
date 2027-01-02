-- Reserve one canonical address per environment, owner and digest before any R2 write.
create schema attachment_private;
revoke all on schema attachment_private from public,anon,authenticated,service_role;
create table attachment_private.reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  environment text not null check(environment in ('local','staging','production')),
  sha256 text not null check(sha256 ~ '^[0-9a-f]{64}$'),
  mime_type text not null,
  size_bytes integer not null check(size_bytes between 1 and 10485760),
  captured_at timestamptz not null default now(),
  unique(user_id,environment,sha256)
);
alter table attachment_private.reservations enable row level security;
revoke all on attachment_private.reservations from public,anon,authenticated,service_role;

create function public.ingest_private_attachment(
 p_user uuid,p_message uuid,p_filename text,p_mime text,p_size integer,p_sha text,p_environment text,p_verified_key text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 m public.conversation_messages;
 obj attachment_private.reservations;
 a public.conversation_attachments;
 expected text;
begin
 select * into m from public.conversation_messages
  where id=p_message and user_id=p_user and channel in ('web_chat','gmail')
   and sender_kind='user' and direction='inbound' and authority='verified_user'
   and (channel<>'gmail' or gmail_message_id is not null) for share;
 if not found or p_filename is null or length(p_filename) not between 3 and 512
    or p_filename<>btrim(p_filename) or p_filename ~ '[[:cntrl:]/]' or strpos(p_filename,chr(92))>0
    or p_mime is null or not (case p_mime
      when 'text/plain' then p_filename ~* '^.+[.]txt$'
      when 'image/png' then p_filename ~* '^.+[.]png$'
      when 'image/jpeg' then p_filename ~* '^.+[.]jpe?g$'
      when 'application/pdf' then p_filename ~* '^.+[.]pdf$'
      else false end)
    or p_size is null or p_size not between 1 and 10485760 or p_sha is null or p_sha !~ '^[a-f0-9]{64}$'
    or p_environment is null or p_environment not in ('local','staging','production')
 then raise exception 'attachment_input_invalid'; end if;
 if p_verified_key is null then
  insert into attachment_private.reservations(user_id,environment,sha256,mime_type,size_bytes)
    values(p_user,p_environment,p_sha,p_mime,p_size) on conflict(user_id,environment,sha256) do nothing;
 end if;
 select * into obj from attachment_private.reservations where user_id=p_user and environment=p_environment
  and sha256=p_sha and mime_type=p_mime and size_bytes=p_size for update;
 if not found then raise exception 'attachment_identity_conflict'; end if;
 if p_verified_key is null then
   return jsonb_build_object('sourceObjectId',obj.id,'capturedAt',obj.captured_at);
 end if;
 expected:=concat_ws('/',case when p_environment='production' then 'prod' else p_environment end,
  p_user,'conversations',to_char(obj.captured_at at time zone 'UTC','YYYY/MM/DD'),'attachment',
  left(p_sha,2),obj.id::text||'-attachment-'||p_sha);
 if p_verified_key<>expected then raise exception 'attachment_identity_conflict'; end if;
 insert into public.source_objects(id,user_id,r2_key,sha256,size_bytes,mime_type,data_classification,source,captured_at)
 values(obj.id,p_user,expected,p_sha,p_size,p_mime,'restricted','conversation_attachment',obj.captured_at)
 on conflict(id) do nothing;
 perform 1 from public.source_objects where id=obj.id and user_id=p_user and sha256=p_sha and size_bytes=p_size
  and mime_type=p_mime and source='conversation_attachment' and data_classification='restricted' and r2_key=expected;
 if not found then raise exception 'attachment_identity_conflict'; end if;
 insert into public.conversation_attachments(user_id,message_id,source_object_id,original_filename,data_classification,retention_state)
 values(p_user,p_message,obj.id,p_filename,'restricted','quarantined')
 on conflict(message_id,source_object_id) do nothing returning * into a;
 if found then
  insert into public.audit_events(user_id,actor_type,action_type,target_type,target_id,result,redacted_after)
   values(p_user,'system','attachment_ingest','conversation_attachment',a.id::text,'success',
    jsonb_build_object('messageId',p_message,'channel',m.channel,'retention','quarantined'));
 else
  select * into a from public.conversation_attachments where message_id=p_message and source_object_id=obj.id
    and user_id=p_user and original_filename=p_filename and retention_state<>'pending_deletion';
  if not found then raise exception 'attachment_link_conflict'; end if;
 end if;
 return jsonb_build_object('attachmentId',a.id,'sourceObjectId',obj.id,'messageId',m.id,'channel',m.channel);
end $$;
revoke all on function public.ingest_private_attachment(uuid,uuid,text,text,integer,text,text,text) from public,anon,authenticated;
grant execute on function public.ingest_private_attachment(uuid,uuid,text,text,integer,text,text,text) to service_role;
