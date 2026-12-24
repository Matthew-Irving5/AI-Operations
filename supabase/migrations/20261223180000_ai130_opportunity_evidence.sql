-- Preserve the complete sourced posting alongside the existing summary fields.
-- Historical rows have no typed evidence and remain readable as legacy records.
alter table public.career_opportunities
  add column opportunity_evidence jsonb;

alter table public.career_opportunities
  add constraint career_opportunity_evidence_contract check (
    opportunity_evidence is null or (
      jsonb_typeof(opportunity_evidence) = 'object'
      and opportunity_evidence ?& array[
        'company','role','workMode','location','experience','salary',
        'postedAt','applicationUrl','deadlineAt','evidence','uncertainty'
      ]
      and jsonb_typeof(opportunity_evidence->'company') = 'string'
      and length(btrim(opportunity_evidence->>'company')) between 1 and 500
      and jsonb_typeof(opportunity_evidence->'role') = 'string'
      and length(btrim(opportunity_evidence->>'role')) between 1 and 500
      and organisation = opportunity_evidence->>'company'
      and title = opportunity_evidence->>'role'
      and opportunity_evidence->>'workMode' in ('remote','hybrid','onsite','unknown')
      and jsonb_typeof(opportunity_evidence->'location') in ('string','null')
      and jsonb_typeof(opportunity_evidence->'experience') in ('string','null')
      and jsonb_typeof(opportunity_evidence->'postedAt') in ('string','null')
      and jsonb_typeof(opportunity_evidence->'deadlineAt') in ('string','null')
      and jsonb_typeof(opportunity_evidence->'applicationUrl') = 'string'
      and opportunity_evidence->>'applicationUrl' ~ '^https://[^/@[:space:]]+([/?#]|$)'
      and case when jsonb_typeof(opportunity_evidence->'evidence') = 'array' then
        jsonb_array_length(jsonb_path_query_array(
          opportunity_evidence, '$.evidence[*] ? (
            @.contractVersion == 1 && @.userId == $owner && @.id.type() == "string" &&
            (@.sourceType == "source_object" || @.sourceType == "research_source" ||
             @.sourceType == "domain_record" || @.sourceType == "external_url" ||
             @.sourceType == "legacy_reference") &&
            (@.confidence == "unknown" || @.confidence == "low" ||
             @.confidence == "medium" || @.confidence == "high") &&
            (@.verificationMethod == "provider_verified" || @.verificationMethod == "user_supplied" ||
             @.verificationMethod == "source_document" || @.verificationMethod == "authoritative_url" ||
             @.verificationMethod == "derived_deterministically" ||
             @.verificationMethod == "model_inference" || @.verificationMethod == "legacy_unclassified")
          )',
          jsonb_build_object('owner', user_id::text)
        )) = jsonb_array_length(opportunity_evidence->'evidence')
      else false end
      and case when jsonb_typeof(opportunity_evidence->'uncertainty') = 'array' then
        not jsonb_path_exists(opportunity_evidence, '$.uncertainty[*] ? (@.type() != "string")')
      else false end
      and case
        when opportunity_evidence->'salary' = 'null'::jsonb then true
        when jsonb_typeof(opportunity_evidence->'salary') = 'object'
          and jsonb_typeof(opportunity_evidence #> '{salary,minMinor}') = 'number'
          and jsonb_typeof(opportunity_evidence #> '{salary,maxMinor}') = 'number'
          and opportunity_evidence #>> '{salary,minMinor}' ~ '^(0|[1-9][0-9]*)$'
          and opportunity_evidence #>> '{salary,maxMinor}' ~ '^(0|[1-9][0-9]*)$'
        then
          (opportunity_evidence #>> '{salary,maxMinor}')::numeric <= 9007199254740991
          and (opportunity_evidence #>> '{salary,minMinor}')::numeric <=
            (opportunity_evidence #>> '{salary,maxMinor}')::numeric
          and opportunity_evidence #>> '{salary,currency}' ~ '^[A-Z]{3}$'
          and opportunity_evidence #>> '{salary,evidence,userId}' = user_id::text
          and opportunity_evidence #>> '{salary,evidence,sourceType}'
            in ('source_object','research_source','domain_record','external_url')
          and opportunity_evidence #>> '{salary,evidence,verificationMethod}'
            in ('authoritative_url','provider_verified','source_document')
          and opportunity_evidence #>> '{salary,evidence,confidence}' in ('medium','high')
          and jsonb_typeof(opportunity_evidence #> '{salary,evidence,retrievedAt}') = 'string'
        else false
      end
    ) is true
  );

-- Only the posting writer needs these fields. No read, mutation of existing
-- rows, status assignment or delegation of privileges is required.
grant insert (id,user_id,title,organisation,source_url,retrieved_at,opportunity_evidence)
  on public.career_opportunities to service_role;
