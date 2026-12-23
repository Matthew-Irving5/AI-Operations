begin;
select plan(12);

select is(site_mfa_private.site_mfa_required(), true, 'migration defaults to required');
update site_mfa_private.site_mode set mode = 'temporary-pause' where singleton;
select is(site_mfa_private.site_mfa_required(), false, 'owner can explicitly pause');
select throws_ok($$update site_mfa_private.site_mode set mode = 'disabled'$$,
  '23514', null, 'unknown mode rejected');
select throws_ok($$update site_mfa_private.site_mode set mode = null$$,
  '23502', null, 'null mode rejected');
delete from site_mfa_private.site_mode;
select is(site_mfa_private.site_mfa_required(), true, 'missing configuration requires MFA');
insert into site_mfa_private.site_mode default values;
select is(site_mfa_private.site_mfa_required(), true, 'insert defaults to required');

set local role anon;
select throws_ok($$select * from site_mfa_private.site_mode$$, '42501', null, 'anon cannot read');
select throws_ok($$update site_mfa_private.site_mode set mode = 'temporary-pause'$$,
  '42501', null, 'anon cannot change mode');
select throws_ok($$select site_mfa_private.site_mfa_required()$$,
  '42501', null, 'anon cannot execute helper');

set local role authenticated;
select throws_ok($$select * from site_mfa_private.site_mode$$, '42501', null, 'authenticated cannot read');
select throws_ok($$update site_mfa_private.site_mode set mode = 'temporary-pause'$$,
  '42501', null, 'authenticated cannot change mode');
select throws_ok($$select site_mfa_private.site_mfa_required()$$,
  '42501', null, 'authenticated cannot execute helper');
reset role;
select * from finish();
rollback;
