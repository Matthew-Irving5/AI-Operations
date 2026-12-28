begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
select set_config('ai107.owner',(select id::text from public.app_users where is_allowed limit 1),true);
select set_config('ai107.chat',(select conversation_id::text from public.create_owned_conversation(
 current_setting('ai107.owner')::uuid,'gmail','personal','Subject',gen_random_uuid(),'thread-42')),true);
select set_config('ai107.parent',gen_random_uuid()::text,true);
insert into public.conversation_messages(id,conversation_id,user_id,direction,sender_kind,channel,semantic_type,
 authority,body_text,body_sha256,deduplication_key,gmail_thread_id,gmail_rfc_message_id,message_references)
values(current_setting('ai107.parent')::uuid,current_setting('ai107.chat')::uuid,
 current_setting('ai107.owner')::uuid,'inbound','user','gmail','request','verified_user',
 'sample',repeat('a',64),'ai107-parent','thread-42','<parent@example.test>',array['<root@example.test>']);
create function pg_temp.enqueue(ctx jsonb) returns jsonb language sql as $$
 insert into public.notifications(user_id,type,recipient,subject,status,dedupe_key,delivery_context)
 select id,'test',email,'[AI Operations] Subject','queued',gen_random_uuid()::text,ctx
 from public.app_users where id=current_setting('ai107.owner')::uuid returning delivery_context
$$;
select is(pg_temp.enqueue('{}'),'{}'::jsonb,'standalone request has no thread');
select is(pg_temp.enqueue(jsonb_build_object('conversationId',current_setting('ai107.chat'),
 'replyMessageId',current_setting('ai107.parent')))->'reply',
 '{"threadId":"thread-42","inReplyTo":"<parent@example.test>","references":["<root@example.test>"]}'::jsonb,
 'derive reply thread and RFC headers from verified parent');
select throws_ok($$select pg_temp.enqueue('{"reply":{"threadId":"spoof"}}')$$,
 '22023','invalid_notification_context','forged headers denied');
select throws_ok($$select pg_temp.enqueue(jsonb_build_object('replyMessageId',current_setting('ai107.parent')))$$,
 '23503','notification_source_not_owned','parent without owned conversation denied');
select throws_ok($$select pg_temp.enqueue(jsonb_build_object('reportId',gen_random_uuid()))$$,
 '23503','notification_source_not_owned','unknown report denied');
select throws_ok($$update public.notifications set delivery_context='{}'
 where delivery_context->>'replyMessageId'=current_setting('ai107.parent')$$,
 '23514','notification_context_immutable','cannot change context after enqueue');
select * from finish();
rollback;
