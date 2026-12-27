begin;
select no_plan();
select set_config('ai186.owner',(select id::text from public.app_users where is_allowed limit 1),true);
select set_config('ai186.chat',(select conversation_id::text from public.create_owned_conversation(
  current_setting('ai186.owner')::uuid,'web_chat','finance','Synthetic append',gen_random_uuid())),true);
select set_config('ai186.message',jsonb_build_object('body_text','sample',
  'body_sha256',encode(sha256(convert_to('sample','UTF8')),'hex'),
  'semantic_type','request','correlation_id',gen_random_uuid())::text,true);
create function pg_temp.send_message(payload jsonb default current_setting('ai186.message')::jsonb,
  owner_id uuid default current_setting('ai186.owner')::uuid, token text default 'sample-key')
returns table(message_id uuid,duplicate boolean) language sql as $$
  select * from public.append_owned_web_message(owner_id,current_setting('ai186.chat')::uuid,payload,token)
$$;
set local role anon;
select throws_ok('select * from pg_temp.send_message()', '42501', null, 'anonymous denied');
reset role;
set local role authenticated;
select throws_ok('select * from pg_temp.send_message()', '42501', null, 'browser RPC denied');
reset role;
set local role service_role;
select throws_ok('select * from pg_temp.send_message(owner_id=>gen_random_uuid())','42501',
  'conversation_owner_not_allowed','wrong owner denied');
select throws_ok($$select * from pg_temp.send_message(current_setting('ai186.message')::jsonb ||
  '{"channel":"gmail"}')$$,'22023','invalid_message_input','channel spoof denied');
select throws_ok($$select * from pg_temp.send_message(current_setting('ai186.message')::jsonb ||
  '{"body_text":"different"}')$$,'22023','invalid_message_input','wrong digest rejected');
select is((select duplicate from pg_temp.send_message()),false,'first append creates');
reset role;
create temporary table saved as select m.id,c.last_message_at from public.conversation_messages m
  join public.conversations c on c.id=m.conversation_id where c.id=current_setting('ai186.chat')::uuid;
select ok((select channel='web_chat' and sender_kind='user' and authority='verified_user'
  and manager_code is null and direction='inbound' and processing_status='received'
  and created_at=(select last_message_at from saved) from public.conversation_messages
  where id=(select id from saved)), 'verified inbound identity and timeline');
select ok((select duplicate and message_id=(select id from saved) from pg_temp.send_message()),'exact replay');
select throws_ok($$select * from pg_temp.send_message(current_setting('ai186.message')::jsonb ||
  '{"semantic_type":"command"}')$$,'23505','message_replay_conflict','changed content conflicts');
create function pg_temp.block_timeline() returns trigger language plpgsql as $$
begin raise exception 'synthetic_timeline_failure'; end $$;
create trigger block_timeline before update on public.conversations for each row execute function pg_temp.block_timeline();
select lives_ok('select * from pg_temp.send_message()','duplicate never updates timeline');
select throws_ok($$select * from pg_temp.send_message(token=>'other-key')$$,
  'P0001','synthetic_timeline_failure','timeline failure aborts append');
drop trigger block_timeline on public.conversations;
update public.conversations set status='closed' where id=current_setting('ai186.chat')::uuid;
select throws_ok($$select * from pg_temp.send_message(token=>'other-key')$$,
  '55000','conversation_not_open','closed conversation denied');
select is((select count(*) from public.conversation_messages where conversation_id=current_setting('ai186.chat')::uuid),
  1::bigint,'one message despite retries, failures and denials');
select * from finish();
rollback;
