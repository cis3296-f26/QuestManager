-- SCRUM-130 fix: unchecking a quest takes back the coins it actually paid.
-- Before, uncomplete_task worked the refund out from the quest's CURRENT difficulty,
-- so if the difficulty changed after completion (e.g. from another tab), a hard
-- quest that paid 30 coins only had 10 taken back.
--
-- Now the amount paid is saved on the quest (tasks.reward_amount) at the moment it
-- is rewarded, and uncomplete_task refunds exactly that amount.
-- Safe to run more than once.

alter table public.tasks
    add column if not exists reward_amount integer;

-- Drop the trigger first so the backfill below isn't undone by it on a re-run.
drop trigger if exists tasks_track_reward_amount on public.tasks;

-- Quests completed before this ran have no saved amount; give them their current one.
update public.tasks
   set reward_amount = case difficulty
        when 'easy'   then 10
        when 'medium' then 20
        when 'hard'   then 30
        else 0
   end
 where rewarded and reward_amount is null;

-- Saves the reward whenever a quest becomes rewarded, so complete_task doesn't need
-- to change. Amounts must match complete_task (easy 10, medium 20, hard 30).
-- Players can't set reward_amount themselves: on any other update it keeps its old value.
create or replace function public.tasks_track_reward_amount()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    if tg_op = 'INSERT' then
        new.reward_amount := null;
    elsif new.rewarded and not coalesce(old.rewarded, false) then
        new.reward_amount := case new.difficulty
            when 'easy'   then 10
            when 'medium' then 20
            when 'hard'   then 30
            else 0
        end;
    elsif not coalesce(new.rewarded, false) then
        new.reward_amount := null;
    else
        new.reward_amount := old.reward_amount;
    end if;
    return new;
end;
$$;

create trigger tasks_track_reward_amount
    before insert or update on public.tasks
    for each row execute function public.tasks_track_reward_amount();

create or replace function public.uncomplete_task(p_task_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_task   public.tasks%rowtype;
    v_reward integer;
begin
    -- Only the quest's owner can undo it.
    select * into v_task
      from public.tasks
     where id = p_task_id and user_id = auth.uid()
       for update;

    if not found then
        raise exception 'Quest not found.';
    end if;

    if not v_task.completed then
        return; -- already not done, nothing to undo
    end if;

    -- Refund what was actually paid, not what the current difficulty is worth.
    v_reward := coalesce(v_task.reward_amount, 0);

    -- Take the coins back. Refuse if they were already spent, so players
    -- can't complete, spend, uncheck and complete again for free coins.
    if v_task.rewarded then
        update public.profiles
           set balance = balance - v_reward
         where id = auth.uid() and balance >= v_reward;

        if not found then
            raise exception 'You already spent the coins from this quest, so it can''t be unchecked.';
        end if;
    end if;

    update public.tasks
       set completed = false, rewarded = false   -- the trigger clears reward_amount
     where id = p_task_id;
end;
$$;

revoke all on function public.uncomplete_task(uuid) from public;
grant execute on function public.uncomplete_task(uuid) to authenticated;
