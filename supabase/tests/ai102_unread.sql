begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
select set_config('ai102.owner',(select id::text from public.app_users where is_allowed limit 1),true);
select set_config('ai102.chat',(select conversation_id::text from public.create_owned_conversation(
  current_setting('ai102.owner')::uuid,'web_chat','finance','Unread test',gen_random_uuid())),true);
create function pg_temp.add_message(n integer,internal boolean) returns void language sql as $$
 insert into public.conversation_messages(id,conversation_id,user_id,direction,sender_kind,manager_code,channel,
    semantic_type,authority,body_text,body_sha256,deduplication_key)
 values(('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,current_setting('ai102.chat')::uuid,
    current_setting('ai102.owner')::uuid,case when internal then 'internal' else 'outbound' end,
    'manager','finance',case when internal then 'internal' else 'web_chat' end::public.conversation_channel,
    'response','agent_generated','test',repeat('a',64),'ai102-row-'||n)
$$;
select pg_temp.add_message(1,true);
select pg_temp.add_message(2,false);
insert into public.attention_items(id,user_id,source_manager_code,source_conversation_id,item_type,
 finding,recommended_communication,acknowledgement_required,deduplication_key)
values ('10000000-0000-4000-8000-000000000004',current_setting('ai102.owner')::uuid,'finance',
 current_setting('ai102.chat')::uuid,'test','Synthetic','Review',true,'ai102-attention');
create function pg_temp.unread(messages uuid[] default '{}', attention uuid[] default '{}',
 owner_id uuid default current_setting('ai102.owner')::uuid) returns jsonb language sql as $$
 select public.conversation_unread(owner_id,current_setting('ai102.chat')::uuid,messages,attention)
$$;
set local role authenticated;
select throws_ok('select pg_temp.unread()','42501',null,'no direct browser RPC');
reset role;
set local role service_role;
select throws_ok('select pg_temp.unread(owner_id=>gen_random_uuid())','42501','conversation_owner_not_allowed','other owner denied');
select is(pg_temp.unread()->>'count','2','manager response and action attention only');
select is(pg_temp.unread('{10000000-0000-4000-8000-000000000002}')->>'count','1','only seen message is read');
reset role;
select pg_temp.add_message(3,false);
set local role service_role;
select is(pg_temp.unread('{10000000-0000-4000-8000-000000000002}')->>'count','2','retry cannot hide later append at same timestamp');
select is(pg_temp.unread('{}','{10000000-0000-4000-8000-000000000004}')->>'count','1','read attention independently');
select throws_ok('select * from public.conversation_read_receipts','42501',null,'no direct service role receipt access');
reset role;
select is((select count(*) from public.conversation_read_receipts where conversation_id=current_setting('ai102.chat')::uuid),
 2::bigint,'one receipt per seen item');
select ok((select acknowledged_at is null from public.attention_items where id='10000000-0000-4000-8000-000000000004'),
 'viewing attention cannot acknowledge it');
select * from finish();
rollback;
