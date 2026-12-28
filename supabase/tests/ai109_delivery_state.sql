begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(6);
insert into public.notifications(user_id,type,recipient,subject,status,dedupe_key,last_error)
select id,'test',email,'[AI Operations] Private','uncertain','ai109-test','private fixture'
from public.app_users where id='00000000-0000-0000-0000-000000000101';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000101","role":"authenticated","aal":"aal2"}',true);
select ok(exists(select 1 from public.owned_delivery_state() where delivery_status='uncertain' and owner_id=auth.uid()),'Owner sees uncertain state');
select ok(not exists(select 1 from public.owned_delivery_state() s where to_jsonb(s) ?| array['recipient','subject','last_error','delivery_context','body_reference']),'No sensitive fields');
select throws_ok('select * from public.notifications','42501',null,'Table remains private');
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000102","role":"authenticated","aal":"aal2"}',true);
select throws_ok('select * from public.owned_delivery_state()','42501',null,'Unapproved account denied');
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000101","role":"authenticated","aal":"aal1"}',true);
select throws_ok('select * from public.owned_delivery_state()','42501',null,'Insufficient assurance denied');
reset role;
set local role anon;
select throws_ok('select * from public.owned_delivery_state()','42501',null,'Anonymous denied');
reset role;
select * from finish();
rollback;
