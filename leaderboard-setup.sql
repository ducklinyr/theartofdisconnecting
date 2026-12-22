create table if not exists public.leaderboard_players (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    score integer not null default 0 check (score >= 0)
);

create unique index if not exists leaderboard_players_name_lower_uidx
    on public.leaderboard_players (lower(name));

alter table public.leaderboard_players enable row level security;
grant select, insert, update, delete
    on public.leaderboard_players to anon, authenticated;

drop policy if exists "Anyone can read leaderboard players"
    on public.leaderboard_players;
create policy "Anyone can read leaderboard players"
    on public.leaderboard_players for select to anon, authenticated
    using (true);

drop policy if exists "Anyone can add leaderboard players"
    on public.leaderboard_players;
create policy "Anyone can add leaderboard players"
    on public.leaderboard_players for insert to anon, authenticated
    with check (true);

drop policy if exists "Anyone can update leaderboard players"
    on public.leaderboard_players;
create policy "Anyone can update leaderboard players"
    on public.leaderboard_players for update to anon, authenticated
    using (true) with check (true);

drop policy if exists "Anyone can delete leaderboard players"
    on public.leaderboard_players;
create policy "Anyone can delete leaderboard players"
    on public.leaderboard_players for delete to anon, authenticated
    using (true);

create or replace function public.adjust_leaderboard_score(
    target_player_id uuid,
    points_delta integer
)
returns setof public.leaderboard_players
language sql
security invoker
set search_path = public
as $$
    update public.leaderboard_players
    set score = greatest(0, score + points_delta)
    where id = target_player_id
    returning *;
$$;

grant execute on function public.adjust_leaderboard_score(uuid, integer)
    to anon, authenticated;

do $$
begin
    if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'leaderboard_players'
    ) then
        execute 'alter publication supabase_realtime add table public.leaderboard_players';
    end if;
end;
$$;
