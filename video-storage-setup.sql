create table if not exists public.video_admins (
    email text primary key check (email = lower(email))
);

alter table public.video_admins enable row level security;
revoke all on public.video_admins from anon, authenticated;

create or replace function public.is_video_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1
        from public.video_admins
        where email = lower(auth.jwt() ->> 'email')
    );
$$;

revoke all on function public.is_video_admin() from public;
grant execute on function public.is_video_admin() to authenticated;

create table if not exists public.workout_videos (
    id uuid primary key default gen_random_uuid(),
    title text not null check (length(btrim(title)) between 1 and 100),
    description text not null default ''
        check (length(description) <= 500),
    member_name text not null
        check (length(btrim(member_name)) between 1 and 100),
    member_section smallint not null
        check (member_section between 1 and 60),
    storage_path text not null unique
        check (storage_path ~ '^uploads/[0-9a-f-]{36}[.](mp4|mov|webm)$'),
    created_at timestamptz not null default now()
);

create or replace function public.require_uploaded_workout_video()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if not exists (
        select 1
        from storage.objects
        where bucket_id = 'member-videos'
          and name = new.storage_path
    ) then
        raise exception 'The video file must be uploaded before its details can be saved.';
    end if;

    return new;
end;
$$;

revoke all on function public.require_uploaded_workout_video() from public;

drop trigger if exists require_uploaded_workout_file
    on public.workout_videos;
create trigger require_uploaded_workout_file
    before insert on public.workout_videos
    for each row execute function public.require_uploaded_workout_video();

alter table public.workout_videos enable row level security;
grant insert on public.workout_videos to anon, authenticated;
grant select, delete on public.workout_videos to authenticated;

drop policy if exists "Visitors can submit workout video details"
    on public.workout_videos;
create policy "Visitors can submit workout video details"
    on public.workout_videos for insert to anon, authenticated
    with check (true);

drop policy if exists "Video admins can read workout videos"
    on public.workout_videos;
create policy "Video admins can read workout videos"
    on public.workout_videos for select to authenticated
    using (public.is_video_admin());

drop policy if exists "Video admins can remove workout videos"
    on public.workout_videos;
create policy "Video admins can remove workout videos"
    on public.workout_videos for delete to authenticated
    using (public.is_video_admin());

insert into storage.buckets (
    id,
    name,
    public,
    file_size_limit,
    allowed_mime_types
)
values (
    'member-videos',
    'member-videos',
    false,
    1073741824,
    array['video/mp4', 'video/quicktime', 'video/webm']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Visitors can upload member videos"
    on storage.objects;
create policy "Visitors can upload member videos"
    on storage.objects for insert to anon, authenticated
    with check (
        bucket_id = 'member-videos'
        and name ~ '^uploads/[0-9a-f-]{36}[.](mp4|mov|webm)$'
    );

drop policy if exists "Video admins can read member videos"
    on storage.objects;
create policy "Video admins can read member videos"
    on storage.objects for select to authenticated
    using (
        bucket_id = 'member-videos'
        and public.is_video_admin()
    );

drop policy if exists "Video admins can delete member videos"
    on storage.objects;
create policy "Video admins can delete member videos"
    on storage.objects for delete to authenticated
    using (
        bucket_id = 'member-videos'
        and public.is_video_admin()
    );

do $$
begin
    if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'workout_videos'
    ) then
        execute 'alter publication supabase_realtime add table public.workout_videos';
    end if;
end;
$$;
