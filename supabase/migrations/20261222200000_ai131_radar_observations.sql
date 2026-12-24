-- Immutable, user-scoped radar observations. Only the trusted service may record them.
create table public.career_radar_observations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  technology_key text not null check (length(technology_key) between 1 and 160),
  request_id uuid not null,
  revision integer not null check (revision > 0),
  claim text not null check (length(btrim(claim)) > 0),
  category text not null check (length(btrim(category)) > 0),
  maturity text not null check (length(btrim(maturity)) > 0),
  overlap text not null check (length(btrim(overlap)) > 0),
  rationale text not null check (length(btrim(rationale)) > 0),
  status text not null check (status in ('uncertain','verified')),
  published_at timestamptz not null,
  retrieved_at timestamptz not null check (retrieved_at >= published_at),
  evidence_reference_id uuid,
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  request_hash text not null check (request_hash ~ '^[a-f0-9]{64}$'),
  change_kind text not null check (change_kind in ('new','changed','unchanged')),
  created_at timestamptz not null default now(),
  unique (user_id, request_id),
  unique (user_id, technology_key, revision),
  foreign key (evidence_reference_id, user_id)
    references public.evidence_references(id, user_id),
  check (status <> 'verified' or evidence_reference_id is not null)
);
alter table public.career_radar_observations enable row level security;
create policy career_radar_read on public.career_radar_observations for select to authenticated
  using (user_id = auth.uid() and public.is_allowed_aal2());
revoke all on public.career_radar_observations from public, anon, authenticated, service_role;
grant select on public.career_radar_observations to authenticated;

-- Match JavaScript's whitespace normalization used by the contract fingerprint.
create function public.career_radar_material_text(p_text text) returns text
language sql immutable strict set search_path = '' as $$
  with whitespace as (
    select string_agg(chr(code),'') as chars from unnest(array[
      9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,
      8200,8201,8202,8232,8233,8239,8287,12288,65279
    ]) as code
  )
  select btrim(regexp_replace(translate(p_text,chars,repeat(' ',length(chars))), ' +',' ','g'))
  from whitespace;
$$;
revoke all on function public.career_radar_material_text(text) from public, anon, authenticated, service_role;

create function public.record_career_radar_observation(
  p_user_id uuid, p_technology_key text, p_request_id uuid, p_observation jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_prior public.career_radar_observations%rowtype;
  v_existing public.career_radar_observations%rowtype;
  v_evidence public.evidence_references%rowtype;
  v_evidence_id uuid;
  v_published timestamptz;
  v_retrieved timestamptz;
  v_fingerprint text;
  v_request_hash text;
  v_kind text;
  v_id uuid;
  v_field text;
  v_material text[];
begin
  if p_user_id is null or p_request_id is null or p_technology_key is null
    or length(p_technology_key) not between 1 and 160
    or p_technology_key <> btrim(p_technology_key)
    or jsonb_typeof(p_observation) is distinct from 'object'
    or p_observation - array['claim','category','maturity','overlap','rationale','status',
      'publishedAt','retrievedAt','evidence'] <> '{}'::jsonb
    or (jsonb_typeof(p_observation->'evidence') is distinct from 'null'
      and (jsonb_typeof(p_observation->'evidence') is distinct from 'object'
        or jsonb_typeof(p_observation->'evidence'->'id') is distinct from 'string')) then
    raise exception 'invalid_radar_observation' using errcode = '22023';
  end if;
  foreach v_field in array array['claim','category','maturity','overlap','rationale','status',
    'publishedAt','retrievedAt'] loop
    if jsonb_typeof(p_observation->v_field) is distinct from 'string'
      or length(btrim(p_observation->>v_field)) = 0 then
      raise exception 'invalid_radar_observation' using errcode = '22023';
    end if;
  end loop;
  if p_observation->>'status' not in ('uncertain','verified')
    or (p_observation->>'publishedAt') !~ '(Z|[+-][0-9]{2}:[0-9]{2})$'
    or (p_observation->>'retrievedAt') !~ '(Z|[+-][0-9]{2}:[0-9]{2})$' then
    raise exception 'invalid_radar_observation' using errcode = '22023';
  end if;
  v_published := (p_observation->>'publishedAt')::timestamptz;
  v_retrieved := (p_observation->>'retrievedAt')::timestamptz;
  if v_published > v_retrieved then
    raise exception 'invalid_radar_observation' using errcode = '22023';
  end if;
  v_evidence_id := nullif(p_observation->'evidence'->>'id','')::uuid;
  if v_evidence_id is not null then
    select * into v_evidence from public.evidence_references
      where id = v_evidence_id and user_id = p_user_id;
    if not found then
      raise exception 'radar_evidence_not_owned' using errcode = '42501';
    end if;
  end if;
  if p_observation->>'status' = 'verified' and
    (v_evidence_id is null or v_evidence.source_type = 'legacy_reference'
      or v_evidence.retrieved_at is distinct from v_retrieved
      or v_evidence.verification_method not in ('authoritative_url','provider_verified','source_document')
      or v_evidence.confidence not in ('medium','high')) then
    raise exception 'radar_evidence_unconfirmed' using errcode = '22023';
  end if;
  v_material := array[
    public.career_radar_material_text(p_observation->>'claim'),
    public.career_radar_material_text(p_observation->>'category'),
    public.career_radar_material_text(p_observation->>'maturity'),
    public.career_radar_material_text(p_observation->>'overlap'),
    p_observation->>'status'
  ];
  v_fingerprint := encode(extensions.digest(convert_to(array_to_json(v_material)::text,'UTF8'),'sha256'),'hex');
  v_request_hash := encode(extensions.digest(convert_to(
    jsonb_build_array(p_technology_key,p_observation)::text,'UTF8'),'sha256'),'hex');
  -- Serialize both request identity and technology history for concurrent submissions.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text || ':radar-request:' || p_request_id::text,0));
  select * into v_existing from public.career_radar_observations
    where user_id = p_user_id and request_id = p_request_id;
  if found then
    if v_existing.request_hash <> v_request_hash then
      raise exception 'radar_request_conflict' using errcode = '23505';
    end if;
    return jsonb_build_object('id',v_existing.id,'kind',v_existing.change_kind,
      'fingerprint',v_existing.fingerprint,'replay',true);
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text || ':radar-key:' || p_technology_key,0));
  select * into v_prior from public.career_radar_observations
    where user_id = p_user_id and technology_key = p_technology_key
    order by revision desc limit 1;
  v_kind := case when not found then 'new'
    when v_prior.fingerprint = v_fingerprint then 'unchanged' else 'changed' end;
  insert into public.career_radar_observations(user_id,technology_key,request_id,revision,
    claim,category,maturity,overlap,rationale,status,published_at,retrieved_at,
    evidence_reference_id,fingerprint,request_hash,change_kind)
  values (p_user_id,p_technology_key,p_request_id,coalesce(v_prior.revision,0)+1,
    p_observation->>'claim',p_observation->>'category',p_observation->>'maturity',
    p_observation->>'overlap',p_observation->>'rationale',p_observation->>'status',
    v_published,v_retrieved,v_evidence_id,v_fingerprint,v_request_hash,v_kind)
  returning id into v_id;
  return jsonb_build_object('id',v_id,'kind',v_kind,'fingerprint',v_fingerprint,'replay',false);
end;
$$;
revoke all on function public.record_career_radar_observation(uuid,text,uuid,jsonb)
  from public, anon, authenticated;
grant execute on function public.record_career_radar_observation(uuid,text,uuid,jsonb) to service_role;
