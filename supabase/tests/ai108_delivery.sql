begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(9);
update public.notifications set available_at=now()+interval '1 day' where status='queued';
insert into public.notifications(user_id,type,recipient,subject,status,dedupe_key)
select u.id,'test',u.email,'[AI Operations] Test','queued','ai108-'||k
from (select id,email from public.app_users where is_allowed limit 1) u
cross join unnest(array['ack','timeout','expired','retry','unknown']) as k;
set local role service_role;
select is((select count(*) from public.claim_notification_delivery('worker',10) where dedupe_key like 'ai108-%'),5::bigint,'Worker claims each delivery once');
reset role;
select throws_ok($$select public.complete_notification_delivery(id,'other','msg') from public.notifications where dedupe_key='ai108-ack'$$,'P0001','notification_lease_not_owned','Wrong worker denied');
select is((public.complete_notification_delivery(id,'worker','msg')).status,'sent','Acknowledged once') from public.notifications where dedupe_key='ai108-ack';
select is((public.complete_notification_delivery(id,'worker',null,'gmail_delivery_unconfirmed')).status,'uncertain','Timeout never automatically requeued') from public.notifications where dedupe_key='ai108-timeout';
select is((public.complete_notification_delivery(id,'worker',null,'private synthetic content')).last_error,'gmail_delivery_unconfirmed','Unknown failures redacted') from public.notifications where dedupe_key='ai108-unknown';
select is((public.complete_notification_delivery(id,'worker',null,'gmail_send_429')).status,'queued','Explicit throttling can retry') from public.notifications where dedupe_key='ai108-retry';
update public.notifications set lease_expires_at=now()-interval '1 second' where dedupe_key='ai108-expired';
update public.notifications set available_at=now() where dedupe_key like 'ai108-%';
select results_eq($$select dedupe_key from public.claim_notification_delivery('next',10) where dedupe_key like 'ai108-%'$$,$$values ('ai108-retry'::text)$$,'Only confirmed rejection reclaims');
select is((select count(*) from public.notifications where dedupe_key like 'ai108-%' and status='uncertain' and attempt_count=1 and lease_owner is null),3::bigint,'Expired and ambiguous claims require reconciliation');
select ok(gmail_message_id='msg' and attempt_count=1 and sent_at is not null,'Receipt survives replay') from public.notifications where dedupe_key='ai108-ack';
select * from finish();
rollback;
