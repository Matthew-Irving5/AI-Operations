-- Private SQL configuration for future site MFA gate integration.
-- The migration owner controls this singleton. No application role can change it.
create schema site_mfa_private;
revoke all on schema site_mfa_private from public, anon, authenticated, service_role;

create table site_mfa_private.site_mode (
  singleton boolean primary key default true check (singleton),
  mode text not null default 'required' check (mode in ('required', 'temporary-pause'))
);
alter table site_mfa_private.site_mode enable row level security;
revoke all on table site_mfa_private.site_mode from public, anon, authenticated, service_role;
insert into site_mfa_private.site_mode (singleton, mode) values (true, 'required');

-- Invoker privileges are intentional. Missing or unexpected state fails closed.
create function site_mfa_private.site_mfa_required()
returns boolean
language sql stable security invoker
set search_path = pg_catalog, site_mfa_private
as $$
  select coalesce(
    (select case when mode = 'temporary-pause' then false else true end
     from site_mfa_private.site_mode where singleton),
    true
  );
$$;
revoke all on function site_mfa_private.site_mfa_required()
  from public, anon, authenticated, service_role;
