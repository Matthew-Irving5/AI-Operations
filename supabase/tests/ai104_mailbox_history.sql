begin;
select no_plan();
select set_config('ai104.owner',(select id::text from public.app_users where is_allowed limit 1),true);
select set_config('ai104.connection',gen_random_uuid()::text,true);
insert into public.connections(id,user_id,provider,account_label,account_role,environment,status,sync_enabled,scopes)
values(current_setting('ai104.connection')::uuid,current_setting('ai104.owner')::uuid,'google','mail@example.invalid',
 'ai_operations_mailbox_staging','staging','connected',true,
 array['openid','email','https://www.googleapis.com/auth/gmail.readonly','https://www.googleapis.com/auth/gmail.send']);
create function pg_temp.accept_batch(prev text,nxt text,mid text default 'first',body text default 'sample',
 owner_id uuid default current_setting('ai104.owner')::uuid) returns integer language sql as $$
 select public.commit_mailbox_history(owner_id,current_setting('ai104.connection')::uuid,prev,nxt,now()+interval '1 day',
 jsonb_build_array(jsonb_build_object('body',body,'gmailMessageId',mid,'gmailThreadId','thread104',
 'rfcMessageId','<id@example.invalid>','receivedAt',now(),'correlationId',gen_random_uuid())));
$$;
set local role authenticated;
select throws_ok($$select pg_temp.accept_batch(null,'100')$$,'42501',null,'browser denied');
set local role service_role;
select throws_ok($$select pg_temp.accept_batch(null,'100','first','sample',gen_random_uuid())$$,'P0001','mailbox_unavailable','owner required');
select is(pg_temp.accept_batch(null,'100'),1,'first delivery');
select is(pg_temp.accept_batch('100','101'),0,'repeat suppressed');
select throws_ok($$select pg_temp.accept_batch('100','102')$$,'P0001','mailbox_cursor_conflict','late push');
select throws_ok($$select pg_temp.accept_batch('101','102','first','changed')$$,'P0001','mailbox_message_conflict','changed identity rolls back');
select is(pg_temp.accept_batch('101','102','second'),1,'next message');
reset role;
select is((select count(*) from public.conversation_messages where gmail_thread_id='thread104' and processing_status='received'),2::bigint,'exactly two inbox items');
select is((select count(distinct conversation_id) from public.conversation_messages where gmail_thread_id='thread104'),1::bigint,'same conversation');
select is((select count(*) from public.integration_cursors where connection_id=current_setting('ai104.connection')::uuid),2::bigint,'watch and history persisted');
select * from finish();
rollback;
