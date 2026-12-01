-- psql-only test suite. Use a NEW DISPOSABLE PostgreSQL database, never the live project.
\set ON_ERROR_STOP on
do $$ begin
    if to_regclass('public.profiles') is not null or to_regclass('auth.users') is not null then
        raise exception 'This fixture requires a NEW DISPOSABLE database without auth/users or profiles.';
    end if;
end $$;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
do $$ begin
    if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
end $$;
create table public.profiles(id uuid primary key references auth.users(id), balance integer not null default 0);
create table public.tasks(
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id),
    title text, difficulty text not null,
    completed boolean not null default false,
    rewarded boolean not null default false);

-- Stand-in for the team's complete_task (lives only in Supabase): pays 10/20/30 once.
create function public.complete_task(p_task_id uuid) returns integer language plpgsql
security definer set search_path = public as $$
declare v_task public.tasks; v_reward integer;
begin
    select * into v_task from public.tasks where id = p_task_id and user_id = auth.uid() for update;
    if not found then raise exception 'Quest not found.'; end if;
    v_reward := case v_task.difficulty when 'easy' then 10 when 'medium' then 20 when 'hard' then 30 else 0 end;
    if not v_task.rewarded then
        update public.profiles set balance = balance + v_reward where id = auth.uid();
    end if;
    update public.tasks set completed = true, rewarded = true where id = p_task_id;
    return v_reward;
end $$;

insert into auth.users values ('00000000-0000-0000-0000-000000000001');
insert into public.profiles values ('00000000-0000-0000-0000-000000000001', 0);
insert into public.tasks(id, user_id, title, difficulty) values
    ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','legacy','hard');

-- Same order as the live project: the first uncheck migration, a quest finished, then the fix.
\ir ../migrations/20261127000000_uncomplete_task.sql
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.complete_task('10000000-0000-0000-0000-000000000001');
\ir ../migrations/20261201000000_store_quest_reward.sql
\ir ../migrations/20261201000000_store_quest_reward.sql

create function pg_temp.assert(ok boolean, message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'TEST FAILED: %', message; end if; end $$;
create function pg_temp.balance() returns integer language sql as
    $$ select balance from public.profiles where id = auth.uid() $$;

-- Quests completed before the fix get their amount backfilled.
select pg_temp.assert((select reward_amount from public.tasks where title='legacy') = 30, 'legacy quest backfilled');
select public.uncomplete_task('10000000-0000-0000-0000-000000000001');
select pg_temp.assert(pg_temp.balance() = 0, 'legacy refund is 30');

-- The bug: hard quest pays 30, difficulty changed to easy elsewhere, undo must still take 30.
insert into public.tasks(id, user_id, title, difficulty) values
    ('20000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','hard quest','hard');
select public.complete_task('20000000-0000-0000-0000-000000000002');
select pg_temp.assert(pg_temp.balance() = 30, 'hard quest paid 30');
update public.tasks set difficulty = 'easy' where id = '20000000-0000-0000-0000-000000000002';
select pg_temp.assert((select reward_amount from public.tasks where title='hard quest') = 30, 'saved amount survives difficulty change');
select public.uncomplete_task('20000000-0000-0000-0000-000000000002');
select pg_temp.assert(pg_temp.balance() = 0, 'undo takes back 30, not 10');
select pg_temp.assert((select reward_amount is null and not completed and not rewarded from public.tasks where title='hard quest'), 'undo clears the quest');

-- Re-completing pays (and saves) the new difficulty.
select public.complete_task('20000000-0000-0000-0000-000000000002');
select pg_temp.assert(pg_temp.balance() = 10 and (select reward_amount from public.tasks where title='hard quest') = 10, 're-complete as easy saves 10');
select public.uncomplete_task('20000000-0000-0000-0000-000000000002');
select pg_temp.assert(pg_temp.balance() = 0, 're-complete refund is 10');

-- Players can't edit reward_amount directly, or set it when creating a quest.
select public.complete_task('20000000-0000-0000-0000-000000000002');
update public.tasks set reward_amount = 0 where id = '20000000-0000-0000-0000-000000000002';
select pg_temp.assert((select reward_amount from public.tasks where title='hard quest') = 10, 'direct edit of reward_amount ignored');
insert into public.tasks(user_id, title, difficulty, reward_amount) values
    ('00000000-0000-0000-0000-000000000001','sneaky','easy', 500);
select pg_temp.assert((select reward_amount is null from public.tasks where title='sneaky'), 'insert cannot set reward_amount');

-- Still blocked when the coins were already spent.
update public.profiles set balance = 5 where id = auth.uid();
do $$ begin
    begin
        perform public.uncomplete_task('20000000-0000-0000-0000-000000000002');
        raise exception 'TEST FAILED: undo allowed after coins were spent';
    exception when raise_exception then
        if sqlerrm like 'TEST FAILED%' then raise; end if;
    end;
end $$;
select pg_temp.assert(pg_temp.balance() = 5, 'balance untouched when blocked');

\echo 'uncomplete-task: all tests passed'
