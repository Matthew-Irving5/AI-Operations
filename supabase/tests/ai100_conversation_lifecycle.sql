begin;
select plan(8);
select set_config('ai100.owner',(select id::text from public.app_users where is_allowed limit 1),true);
select set_config('ai100.chat',(select conversation_id::text from public.create_owned_conversation(
  current_setting('ai100.owner')::uuid,'web_chat','personal','Synthetic timeline',gen_random_uuid())),true);
insert into public.conversation_messages
  (conversation_id,user_id,direction,sender_kind,channel,semantic_type,authority,body_text,
   body_sha256,deduplication_key,created_at)
select current_setting('ai100.chat')::uuid,current_setting('ai100.owner')::uuid,
  'inbound','user','web_chat','statement','verified_user','fixture',
  encode(sha256(convert_to('fixture','UTF8')),'hex'),'ai100-item-'||n,'2026-12-01 00:00:00.123456+00'
from generate_series(1,100) n;

set local role service_role;
create temporary table page_one on commit drop as
  select id,created_at from public.conversation_messages
  where conversation_id=current_setting('ai100.chat')::uuid and user_id=current_setting('ai100.owner')::uuid
  order by created_at desc,id desc limit 27;
select is((select count(*) from page_one),27::bigint,'service can read owner timeline');
reset role;
insert into public.conversation_messages
  (conversation_id,user_id,direction,sender_kind,channel,semantic_type,authority,body_text,
   body_sha256,deduplication_key,created_at)
values(current_setting('ai100.chat')::uuid,current_setting('ai100.owner')::uuid,
  'inbound','user','web_chat','statement','verified_user','fixture',
  encode(sha256(convert_to('fixture','UTF8')),'hex'),'ai100-new','2026-12-02 00:00:00+00');
set local role service_role;
select is((select count(*) from public.conversation_messages
  where conversation_id=current_setting('ai100.chat')::uuid and user_id=current_setting('ai100.owner')::uuid
  and (created_at,id)<(select created_at,id from page_one order by created_at,id limit 1)),73::bigint,
  'cursor retains every earlier row after a newer append');
select is((select count(*) from public.conversations where id=current_setting('ai100.chat')::uuid
  and user_id=gen_random_uuid()),0::bigint,'wrong owner filter yields no conversation');
update public.conversations set status='closed' where id=current_setting('ai100.chat')::uuid
  and user_id=current_setting('ai100.owner')::uuid and status='open';
select is((select status::text from public.conversations where id=current_setting('ai100.chat')::uuid),'closed','close');
with stale as (update public.conversations set status='archived' where id=current_setting('ai100.chat')::uuid
  and user_id=current_setting('ai100.owner')::uuid and status='open' returning id)
select is((select count(*) from stale),0::bigint,'stale transition cannot override a close');
update public.conversations set status='open' where id=current_setting('ai100.chat')::uuid and status='closed';
select is((select status::text from public.conversations where id=current_setting('ai100.chat')::uuid),'open','reopen');
update public.conversations set status='archived' where id=current_setting('ai100.chat')::uuid and status='open';
select throws_ok($$update public.conversations set status='open' where id=current_setting('ai100.chat')::uuid$$,
  'P0001','invalid_agent_contract_transition: conversations.archived -> open','archived is terminal');
select is((select status::text from public.conversations where id=current_setting('ai100.chat')::uuid),'archived','no mutation');
reset role;
select * from finish();
rollback;
