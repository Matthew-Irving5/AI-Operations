begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(6);
select set_config('ai108.id',gen_random_uuid()::text,true);
insert into public.notifications(id,user_id,type,recipient,subject,status,dedupe_key,lease_owner,attempt_count)
select current_setting('ai108.id')::uuid,id,'test',email,'[AI Operations] Synthetic','sending','ai108-receipt','worker',1
from public.app_users where is_allowed limit 1;
set local role service_role;
select throws_ok($$select public.acknowledge_gmail_delivery(current_setting('ai108.id')::uuid,'wrong','m1','t1')$$,'P0001','notification_lease_not_owned','Wrong lease denied');
select throws_ok($$select public.acknowledge_gmail_delivery(current_setting('ai108.id')::uuid,'worker','m1','bad id')$$,'P0001','invalid_gmail_receipt','Malformed identity denied');
select lives_ok($$select public.acknowledge_gmail_delivery(current_setting('ai108.id')::uuid,'worker','m1','t1')$$,'Worker acknowledges');
select lives_ok($$select public.acknowledge_gmail_delivery(current_setting('ai108.id')::uuid,'worker','m1','t1')$$,'Exact replay');
select throws_ok($$select public.acknowledge_gmail_delivery(current_setting('ai108.id')::uuid,'worker','m1','t2')$$,'P0001','gmail_receipt_conflict','Changed thread rejected');
reset role;
select ok(status='sent' and gmail_thread_id='t1' and gmail_message_id='m1' and attempt_count=1 and lease_owner is null,'Atomic receipt') from public.notifications where dedupe_key='ai108-receipt';
select * from finish();
rollback;
