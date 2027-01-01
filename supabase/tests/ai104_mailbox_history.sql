begin;
select no_plan();
select set_config('ai104.owner',(select id::text from public.app_users where is_allowed limit 1),true);
select set_config('ai104.connection',gen_random_uuid()::text,true);
insert into public.connections(id,user_id,provider,account_label,account_role,environment,status,sync_enabled,scopes)
values(current_setting('ai104.connection')::uuid,current_setting('ai104.owner')::uuid,'google','mail@example.invalid',
 'ai_operations_mailbox_staging','staging','connected',true,
 array['openid','email','https://www.googleapis.com/auth/gmail.readonly','https://www.googleapis.com/auth/gmail.send']);
select set_config('ai105.correlation',gen_random_uuid()::text,true);
insert into public.workflow_runs(user_id,workflow_definition_id,trigger,idempotency_key,correlation_id)
 select current_setting('ai104.owner')::uuid,d.id,'test','ai105-run',current_setting('ai105.correlation')::uuid
 from public.workflow_definitions d join public.managers m on m.id=d.manager_id where m.code='finance' order by d.id limit 1;
create function pg_temp.accept_batch(prev text,nxt text,mid text default 'first',body text default 'sample',
 owner_id uuid default current_setting('ai104.owner')::uuid) returns integer language sql as $$
 select public.commit_mailbox_history(owner_id,current_setting('ai104.connection')::uuid,prev,nxt,now()+interval '1 day',
 jsonb_build_array(jsonb_build_object('body',body,'gmailMessageId',mid,'gmailThreadId','thread104',
 'manager',case when mid='first' then 'finance' else 'travel' end,'rfcMessageId','<id@example.invalid>','receivedAt',now(),'correlationId',case when mid='first' then current_setting('ai105.correlation')::uuid else gen_random_uuid() end)));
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
select is((select count(*) from public.execution_requests where idempotency_key='gmail:first'),1::bigint,'Duplicate delivery queues exactly one request');
select is((select count(*) from public.execution_requests r join public.conversation_messages m
 on m.id=r.source_message_id and m.conversation_id=r.conversation_id and m.correlation_id=r.correlation_id
 where m.gmail_thread_id='thread104' and r.interpreting_manager_code='finance' and r.status='queued'
 and r.authority='verified_user' and r.channel='gmail' and r.mechanism='internal'
 and r.typed_parameters=jsonb_build_object('messageId',m.id)),2::bigint,'Thread owner wins over later aliases and only message references are queued');
select is((select count(*) from public.execution_requests r join public.workflow_runs w on w.id=r.workflow_run_id
 and w.user_id=r.user_id and w.correlation_id=r.correlation_id
 where r.idempotency_key='gmail:first' and w.idempotency_key='ai105-run'),1::bigint,'Existing run is linked to the exact same owner and correlation');
select * from finish();
rollback;
