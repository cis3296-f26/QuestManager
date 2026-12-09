-- Private, browser-reported adventure saves; never public competitive verification.
create schema if not exists qm_adventure;
revoke all on schema qm_adventure from public, anon, authenticated;
create table qm_adventure.saves (
    user_id uuid primary key references auth.users(id) on delete cascade,
    progress jsonb not null default '{"version":1,"levels":{}}'::jsonb,
    updated_at timestamptz not null default now()
);
alter table qm_adventure.saves enable row level security;
revoke all on qm_adventure.saves from public, anon, authenticated;
create policy own_save on qm_adventure.saves for all to authenticated
    using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- The only client entry point. A row lock serializes merges from different devices.
-- A checked SECURITY DEFINER API is needed because the save table is not exposed.
create or replace function public.qm_adventure_sync(p_expected_user uuid, p_progress jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    owner_id uuid := auth.uid();
    saved jsonb; incoming jsonb; old_record jsonb; new_record jsonb;
    combined jsonb := '{}'::jsonb; result jsonb;
    id integer; coin integer; coin_name text; coins jsonb;
    old_rev numeric; new_rev numeric; rev numeric; best numeric; candidate numeric;
begin
    if owner_id is null or p_expected_user is distinct from owner_id then
        raise exception 'Account changed' using errcode = '42501';
    end if;
    if p_progress is null or jsonb_typeof(p_progress) <> 'object'
        or p_progress->'version' is distinct from '1'::jsonb
        or jsonb_typeof(p_progress->'levels') is distinct from 'object'
        or octet_length(p_progress::text) > 20000 then
        raise exception 'Invalid adventure save' using errcode = '22023';
    end if;
    insert into qm_adventure.saves(user_id) values(owner_id) on conflict do nothing;
    select progress into saved from qm_adventure.saves where user_id = owner_id for update;
    for id in 1..10 loop
        old_record := saved->'levels'->id::text;
        incoming := p_progress->'levels'->id::text;
        if incoming->'completed' is distinct from 'true'::jsonb then incoming := null; end if;
        if old_record is null and incoming is null then continue; end if;
        old_rev := coalesce((old_record->>'coinRevision')::numeric, 0);
        new_rev := 0;
        if jsonb_typeof(incoming->'coinRevision') = 'number' then
            candidate := (incoming->>'coinRevision')::numeric;
            if candidate between 1 and 9007199254740991 and trunc(candidate) = candidate then new_rev := candidate; end if;
        end if;
        rev := greatest(old_rev,new_rev);
        coins := '[]'::jsonb;
        for coin in 1..3 loop
            coin_name := 'level-' || id || '-coin-' || coin;
            if (old_rev = rev and jsonb_typeof(old_record->'coinIds') = 'array' and (old_record->'coinIds') ? coin_name)
                or (new_rev = rev and jsonb_typeof(incoming->'coinIds') = 'array' and (incoming->'coinIds') ? coin_name) then
                coins := coins || jsonb_build_array(coin_name);
            end if;
        end loop;
        best := null;
        foreach new_record in array array[old_record,incoming] loop
            if jsonb_typeof(new_record->'bestTimeMs') = 'number' then
                candidate := (new_record->>'bestTimeMs')::numeric;
                if candidate between 1 and 9007199254740991 and trunc(candidate) = candidate then
                    best := least(best,candidate);
                end if;
            end if;
        end loop;
        result := jsonb_build_object('completed',true,'coinIds',coins);
        if best is not null then result := result || jsonb_build_object('bestTimeMs',best); end if;
        if rev > 0 then result := result || jsonb_build_object('coinRevision',rev); end if;
        combined := combined || jsonb_build_object(id::text,result);
    end loop;
    result := jsonb_build_object('version',1,'levels',combined);
    update qm_adventure.saves set progress=result, updated_at=now() where user_id=owner_id;
    return result;
end;
$$;
revoke all on function public.qm_adventure_sync(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.qm_adventure_sync(uuid,jsonb) to authenticated;
comment on function public.qm_adventure_sync(uuid,jsonb) is
    'Private owner-scoped merge of unverified browser saves, independent of community publication.';
