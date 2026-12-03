create extension if not exists pgcrypto;

create table if not exists public.profiles (
    id uuid primary key references auth.users (id) on delete cascade,
    display_name text not null default 'Learner',
    is_admin boolean not null default false,
    created_at timestamptz not null default now()
);

create table if not exists public.user_profiles (
    id uuid primary key references auth.users (id) on delete cascade,
    bio text not null default '' check (char_length(bio) <= 500),
    avatar_path text,
    is_public boolean not null default true,
    updated_at timestamptz not null default now()
);

alter table public.user_profiles drop column if exists website;

insert into public.user_profiles (id)
select id from auth.users
on conflict (id) do nothing;

create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    insert into public.profiles (id, display_name, is_admin)
    values (
        new.id,
        coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), 'Learner'),
        false
    )
    on conflict (id) do nothing;
    return new;
end;
$$;

create or replace function public.create_user_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    insert into public.user_profiles (id) values (new.id)
    on conflict (id) do nothing;
    return new;
end;
$$;

revoke all on function public.create_profile_for_new_user() from public;
revoke all on function public.create_user_profile_for_new_user() from public;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
    after insert on auth.users
    for each row execute procedure public.create_profile_for_new_user();

drop trigger if exists on_auth_user_owner_role_updated on auth.users;
drop function if exists public.sync_platform_owner_role();

drop trigger if exists on_auth_user_profile_created on auth.users;
create trigger on_auth_user_profile_created
    after insert on auth.users
    for each row execute procedure public.create_user_profile_for_new_user();

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1
        from public.profiles p
        where p.id = (select auth.uid())
          and p.is_admin
    );
$$;

revoke all on function public.is_platform_admin() from public;
grant execute on function public.is_platform_admin() to authenticated;

create or replace function public.get_chat_avatar_paths(p_user_ids uuid[])
returns table (user_id uuid, avatar_path text)
language sql
stable
security definer
set search_path = ''
as $$
    select profile.id, profile.avatar_path
    from public.user_profiles profile
    where profile.id = any(p_user_ids)
      and profile.avatar_path is not null
      and (select auth.uid()) is not null;
$$;

revoke all on function public.get_chat_avatar_paths(uuid[]) from public, anon, authenticated;
grant execute on function public.get_chat_avatar_paths(uuid[]) to authenticated;

create table if not exists public.chat_messages (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.profiles (id) on delete cascade,
    body text not null check (char_length(body) between 1 and 1000),
    created_at timestamptz not null default now()
);

create table if not exists public.videos (
    id uuid primary key default gen_random_uuid(),
    title text not null check (char_length(title) between 1 and 140),
    youtube_id text not null check (youtube_id ~ '^[A-Za-z0-9_-]{11}$'),
    subject text not null default 'Arabic',
    created_by uuid references public.profiles (id) on delete set null,
    created_at timestamptz not null default now()
);

create table if not exists public.exams (
    id uuid primary key default gen_random_uuid(),
    title text not null check (char_length(title) between 1 and 180),
    description text not null default '',
    subject text not null default 'Arabic',
    due_at timestamptz,
    questions jsonb not null check (jsonb_typeof(questions) = 'array'),
    created_by uuid references public.profiles (id) on delete set null,
    created_at timestamptz not null default now()
);

create table if not exists public.study_files (
    id uuid primary key default gen_random_uuid(),
    title text not null,
    description text not null default '',
    subject text not null default 'Arabic',
    object_path text not null unique,
    mime_type text not null,
    created_by uuid references public.profiles (id) on delete set null,
    created_at timestamptz not null default now()
);

alter table public.videos alter column subject set default 'Arabic';
alter table public.exams alter column subject set default 'Arabic';
alter table public.study_files alter column subject set default 'Arabic';

create table if not exists public.user_progress (
    user_id uuid primary key references public.profiles (id) on delete cascade,
    data jsonb not null default '{}'::jsonb,
    updated_at timestamptz not null default now()
);

create table if not exists public.exam_results (
    id uuid primary key default gen_random_uuid(),
    attempt_id uuid,
    user_id uuid not null references public.profiles (id) on delete cascade,
    exam_id uuid references public.exams (id) on delete set null,
    student_name text not null,
    quiz_title text not null,
    score integer not null check (score between 0 and 100),
    correct_count integer not null check (correct_count >= 0),
    total_questions integer not null check (total_questions > 0),
    created_at timestamptz not null default now()
);
alter table public.exam_results add column if not exists attempt_id uuid;
alter table public.exam_results add column if not exists essay_answers jsonb not null default '[]'
    check (jsonb_typeof(essay_answers) = 'array' and octet_length(essay_answers::text) <= 262144);
alter table public.exam_results add column if not exists essay_grades jsonb not null default '{}'
    check (jsonb_typeof(essay_grades) = 'object');
create unique index if not exists exam_results_attempt_id_idx
    on public.exam_results (attempt_id)
    where attempt_id is not null;

create table if not exists public.announcements (
    id uuid primary key default gen_random_uuid(),
    title text not null check (char_length(title) between 1 and 120),
    body text not null check (char_length(body) between 1 and 2000),
    created_by uuid references public.profiles (id) on delete set null,
    created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.user_profiles enable row level security;
alter table public.chat_messages enable row level security;
alter table public.videos enable row level security;
alter table public.exams enable row level security;
alter table public.study_files enable row level security;
alter table public.user_progress enable row level security;
alter table public.exam_results enable row level security;
alter table public.announcements enable row level security;

revoke all on public.profiles, public.user_profiles, public.chat_messages, public.videos, public.exams, public.study_files, public.user_progress, public.exam_results, public.announcements
    from public, anon, authenticated;
grant update (display_name) on public.profiles to authenticated;
grant select on public.profiles to authenticated;
grant select, insert, update on public.user_profiles to authenticated;
grant select, insert, update (body), delete on public.chat_messages to authenticated;
grant select, insert, update, delete on public.videos to authenticated;
grant select, insert, update, delete on public.exams to authenticated;
grant select, insert, update, delete on public.study_files to authenticated;
grant select, insert, update on public.user_progress to authenticated;
grant select, insert on public.exam_results to authenticated;
grant update (essay_grades, correct_count, score) on public.exam_results to authenticated;
grant select on public.announcements to anon, authenticated;
grant insert, update, delete on public.announcements to authenticated;
revoke all on storage.objects from public, anon, authenticated;
grant select, insert, update, delete on storage.objects to authenticated;

drop policy if exists "Authenticated users can view profiles" on public.profiles;
create policy "Authenticated users can view profiles"
    on public.profiles for select to authenticated using (true);
drop policy if exists "Users can update their own display name" on public.profiles;
create policy "Users can update their own display name"
    on public.profiles for update to authenticated
    using (id = (select auth.uid()))
    with check (id = (select auth.uid()));

drop policy if exists "Users can read visible profiles" on public.user_profiles;
create policy "Users can read visible profiles"
    on public.user_profiles for select to authenticated
    using (id = (select auth.uid()) or is_public);
drop policy if exists "Users can create their own profile details" on public.user_profiles;
create policy "Users can create their own profile details"
    on public.user_profiles for insert to authenticated
    with check (id = (select auth.uid()));
drop policy if exists "Users can update their own profile details" on public.user_profiles;
create policy "Users can update their own profile details"
    on public.user_profiles for update to authenticated
    using (id = (select auth.uid()))
    with check (id = (select auth.uid()));

drop policy if exists "Authenticated users can read chat" on public.chat_messages;
create policy "Authenticated users can read chat"
    on public.chat_messages for select to authenticated using (true);
drop policy if exists "Users can post as themselves" on public.chat_messages;
create policy "Users can post as themselves"
    on public.chat_messages for insert to authenticated
    with check (user_id = (select auth.uid()));
drop policy if exists "Authors can edit their own chat messages" on public.chat_messages;
create policy "Authors can edit their own chat messages"
    on public.chat_messages for update to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));
drop policy if exists "Authors or admins can delete chat messages" on public.chat_messages;
create policy "Authors or admins can delete chat messages"
    on public.chat_messages for delete to authenticated
    using (user_id = (select auth.uid()) or (select public.is_platform_admin()));

drop policy if exists "Authenticated users can read videos" on public.videos;
create policy "Authenticated users can read videos"
    on public.videos for select to authenticated using (true);
drop policy if exists "Admins can manage videos" on public.videos;
drop policy if exists "Owner can manage videos" on public.videos;
create policy "Owner can manage videos"
    on public.videos for all to authenticated
    using ((select public.is_platform_admin()))
    with check ((select public.is_platform_admin()));

drop policy if exists "Authenticated users can read exams" on public.exams;
create policy "Authenticated users can read exams"
    on public.exams for select to authenticated using (true);
drop policy if exists "Admins can manage exams" on public.exams;
drop policy if exists "Owner can manage exams" on public.exams;
create policy "Owner can manage exams"
    on public.exams for all to authenticated
    using ((select public.is_platform_admin()))
    with check ((select public.is_platform_admin()));

drop policy if exists "Authenticated users can read study files" on public.study_files;
create policy "Authenticated users can read study files"
    on public.study_files for select to authenticated using (true);
drop policy if exists "Admins can manage study files" on public.study_files;
drop policy if exists "Owner can manage study files" on public.study_files;
create policy "Owner can manage study files"
    on public.study_files for all to authenticated
    using ((select public.is_platform_admin()))
    with check ((select public.is_platform_admin()));

drop policy if exists "Users can read their own progress" on public.user_progress;
create policy "Users can read their own progress"
    on public.user_progress for select to authenticated
    using (user_id = (select auth.uid()));
drop policy if exists "Users can create their own progress" on public.user_progress;
create policy "Users can create their own progress"
    on public.user_progress for insert to authenticated
    with check (user_id = (select auth.uid()));
drop policy if exists "Users can update their own progress" on public.user_progress;
create policy "Users can update their own progress"
    on public.user_progress for update to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

drop policy if exists "Users can read their own exam results" on public.exam_results;
create policy "Users can read their own exam results"
    on public.exam_results for select to authenticated
    using (user_id = (select auth.uid()));
drop policy if exists "Platform owner can read all exam results" on public.exam_results;
create policy "Platform owner can read all exam results"
    on public.exam_results for select to authenticated
    using ((select public.is_platform_admin()));
drop policy if exists "Users can create their own exam results" on public.exam_results;
create policy "Users can create their own exam results"
    on public.exam_results for insert to authenticated
    with check (
        user_id = (select auth.uid())
        and essay_answers = '[]'::jsonb
        and essay_grades = '{}'::jsonb
        and not exists (
            select 1 from public.exams exam
            where exam.id = exam_results.exam_id and exam.questions @> '[{"type":"essay"}]'::jsonb
        )
    );

create schema if not exists exam_private;
revoke all on schema exam_private from public, anon;
grant usage on schema exam_private to authenticated;

create or replace function exam_private.submit_written_exam(p_exam_id uuid, p_attempt_id uuid, p_answers jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    learner_id uuid := auth.uid();
    exam public.exams%rowtype;
    written_answers jsonb;
    objective_correct integer;
    question_count integer;
    result_id uuid;
begin
    if learner_id is null then
        raise exception 'Sign in before submitting' using errcode = '42501';
    end if;
    if p_attempt_id is null or p_answers is null or jsonb_typeof(p_answers) <> 'array'
        or octet_length(p_answers::text) > 240000 then
        raise exception 'Invalid exam answers' using errcode = '22023';
    end if;

    select id into result_id from public.exam_results
    where attempt_id = p_attempt_id and user_id = learner_id and exam_id = p_exam_id;
    if found then return result_id; end if;

    select * into exam from public.exams where id = p_exam_id;
    if not found or not exam.questions @> '[{"type":"essay"}]'::jsonb then
        raise exception 'Published essay exam not found' using errcode = '22023';
    end if;
    question_count := jsonb_array_length(exam.questions);
    if jsonb_array_length(p_answers) <> question_count then
        raise exception 'The exam changed. Reopen it before submitting' using errcode = '22023';
    end if;

    select coalesce(jsonb_agg(jsonb_build_object(
               'index', position - 1,
               'prompt', question ->> 'text',
               'answer', case when jsonb_typeof(p_answers -> (position::integer - 1)) = 'string'
                   then left(p_answers ->> (position::integer - 1), 10000) else '' end
           ) order by position) filter (where question ->> 'type' = 'essay'), '[]'::jsonb),
           count(*) filter (where (question ->> 'type') is distinct from 'essay'
               and p_answers -> (position::integer - 1) = question -> 'correct')
    into written_answers, objective_correct
    from jsonb_array_elements(exam.questions) with ordinality as items(question, position);

    insert into public.exam_results (
        attempt_id, user_id, exam_id, student_name, quiz_title,
        score, correct_count, total_questions, essay_answers
    ) values (
        p_attempt_id, learner_id, p_exam_id,
        coalesce((select display_name from public.profiles where id = learner_id), 'Learner'),
        exam.title, round(100.0 * objective_correct / question_count),
        objective_correct, question_count, written_answers
    )
    on conflict (attempt_id) where attempt_id is not null do nothing
    returning id into result_id;

    if result_id is null then
        select id into result_id from public.exam_results
        where attempt_id = p_attempt_id and user_id = learner_id and exam_id = p_exam_id;
        if not found then
            raise exception 'This attempt ID is unavailable' using errcode = '22023';
        end if;
    end if;
    return result_id;
end;
$$;

revoke all on function exam_private.submit_written_exam(uuid, uuid, jsonb) from public, anon;
grant execute on function exam_private.submit_written_exam(uuid, uuid, jsonb) to authenticated;

create or replace function public.submit_written_exam(p_exam_id uuid, p_attempt_id uuid, p_answers jsonb)
returns uuid
language sql
security invoker
set search_path = ''
as $$
    select exam_private.submit_written_exam(p_exam_id, p_attempt_id, p_answers);
$$;

revoke all on function public.submit_written_exam(uuid, uuid, jsonb) from public, anon;
grant execute on function public.submit_written_exam(uuid, uuid, jsonb) to authenticated;

drop policy if exists "Platform owner can grade exam results" on public.exam_results;
create policy "Platform owner can grade exam results"
    on public.exam_results for update to authenticated
    using ((select public.is_platform_admin()))
    with check ((select public.is_platform_admin()));

create or replace function public.grade_exam_essay(p_result_id uuid, p_question_index integer, p_correct boolean)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
    grade_key text := p_question_index::text;
    attempt public.exam_results%rowtype;
    next_correct_count integer;
begin
    if not coalesce(public.is_platform_admin(), false) then
        raise exception 'Only the platform owner can grade essays' using errcode = '42501';
    end if;
    if p_question_index is null or p_correct is null then
        raise exception 'A question and grade are required' using errcode = '22023';
    end if;
    select * into attempt from public.exam_results where id = p_result_id for update;
    if not found or not attempt.essay_answers @> jsonb_build_array(jsonb_build_object('index', p_question_index)) then
        raise exception 'Essay answer not found' using errcode = '22023';
    end if;
    next_correct_count := attempt.correct_count
        - case when attempt.essay_grades -> grade_key = 'true'::jsonb then 1 else 0 end
        + case when p_correct then 1 else 0 end;
    update public.exam_results
    set essay_grades = attempt.essay_grades || jsonb_build_object(grade_key, p_correct),
        correct_count = next_correct_count,
        score = round(100.0 * next_correct_count / attempt.total_questions)
    where id = p_result_id;
end;
$$;

revoke all on function public.grade_exam_essay(uuid, integer, boolean) from public, anon;
grant execute on function public.grade_exam_essay(uuid, integer, boolean) to authenticated;

create or replace function public.get_exam_leaderboard(p_exam_id uuid)
returns table (display_name text, average_score numeric)
language sql
stable
security definer
set search_path = ''
as $$
    select profile.display_name, round(avg(result.score)::numeric, 2)
    from public.exams exam
    join public.exam_results result on result.exam_id = exam.id
    join public.profiles profile on profile.id = result.user_id
    where exam.id = p_exam_id
      and (select auth.uid()) is not null
      and not exists (
          select 1 from jsonb_array_elements(result.essay_answers) essay
          where not (result.essay_grades ? (essay ->> 'index'))
      )
    group by profile.id, profile.display_name
    order by avg(result.score) desc, profile.display_name asc;
$$;

revoke all on function public.get_exam_leaderboard(uuid) from public, anon;
grant execute on function public.get_exam_leaderboard(uuid) to authenticated;

drop policy if exists "Anyone can read announcements" on public.announcements;
create policy "Anyone can read announcements"
    on public.announcements for select to anon, authenticated
    using (true);
drop policy if exists "Platform owner can manage announcements" on public.announcements;
create policy "Platform owner can manage announcements"
    on public.announcements for all to authenticated
    using ((select public.is_platform_admin()))
    with check ((select public.is_platform_admin()));

insert into storage.buckets (id, name, public)
values ('study-resources', 'study-resources', false)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('profile-avatars', 'profile-avatars', false)
on conflict (id) do nothing;

drop policy if exists "Authenticated users can read study resource objects" on storage.objects;
create policy "Authenticated users can read study resource objects"
    on storage.objects for select to authenticated
    using (bucket_id = 'study-resources');
drop policy if exists "Admins can upload study resource objects" on storage.objects;
drop policy if exists "Owner can upload study resource objects" on storage.objects;
create policy "Owner can upload study resource objects"
    on storage.objects for insert to authenticated
    with check (bucket_id = 'study-resources' and (select public.is_platform_admin()));
drop policy if exists "Admins can delete study resource objects" on storage.objects;
drop policy if exists "Owner can delete study resource objects" on storage.objects;
create policy "Owner can delete study resource objects"
    on storage.objects for delete to authenticated
    using (bucket_id = 'study-resources' and (select public.is_platform_admin()));
drop policy if exists "Admins can update study resource objects" on storage.objects;
drop policy if exists "Owner can update study resource objects" on storage.objects;
create policy "Owner can update study resource objects"
    on storage.objects for update to authenticated
    using (bucket_id = 'study-resources' and (select public.is_platform_admin()))
    with check (bucket_id = 'study-resources' and (select public.is_platform_admin()));

drop policy if exists "Users can read their own profile pictures" on storage.objects;
drop policy if exists "Authenticated users can read chat profile pictures" on storage.objects;
create policy "Authenticated users can read chat profile pictures"
    on storage.objects for select to authenticated
    using (bucket_id = 'profile-avatars');
drop policy if exists "Users can upload their own profile pictures" on storage.objects;
create policy "Users can upload their own profile pictures"
    on storage.objects for insert to authenticated
    with check (bucket_id = 'profile-avatars' and split_part(name, '/', 1) = (select auth.uid())::text);
drop policy if exists "Users can update their own profile pictures" on storage.objects;
create policy "Users can update their own profile pictures"
    on storage.objects for update to authenticated
    using (bucket_id = 'profile-avatars' and split_part(name, '/', 1) = (select auth.uid())::text)
    with check (bucket_id = 'profile-avatars' and split_part(name, '/', 1) = (select auth.uid())::text);
drop policy if exists "Users can delete their own profile pictures" on storage.objects;
create policy "Users can delete their own profile pictures"
    on storage.objects for delete to authenticated
    using (bucket_id = 'profile-avatars' and split_part(name, '/', 1) = (select auth.uid())::text);

-- Weekly focus rankings expose an alias and aggregate only for learners who join.
create table if not exists public.focus_leaderboard_members (
    user_id uuid primary key references public.profiles (id) on delete cascade,
    alias text not null default upper(left(replace(gen_random_uuid()::text, '-', ''), 8))
);

alter table public.focus_leaderboard_members
    add column if not exists share_display_name boolean not null default false;

alter table public.focus_leaderboard_members enable row level security;
revoke all on public.focus_leaderboard_members from public, anon, authenticated;

create or replace function public.set_focus_leaderboard_membership(p_join boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    learner uuid := auth.uid();
begin
    if learner is null then
        raise exception 'Authentication required' using errcode = '42501';
    end if;
    if p_join then
        insert into public.focus_leaderboard_members (user_id, share_display_name)
        values (learner, true)
        on conflict (user_id) do update set share_display_name = true;
    else
        delete from public.focus_leaderboard_members where user_id = learner;
    end if;
end;
$$;

create or replace function public.get_focus_leaderboard()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
    with bounds as (
        select date_trunc('week', now() at time zone 'UTC')::date as first_day,
               (now() at time zone 'UTC')::date as today
    ), scores as (
        select member.alias, profile.display_name, member.user_id = auth.uid() as mine,
               round(sum(day_total.minutes))::integer as minutes
        from public.focus_leaderboard_members member
        join public.user_progress progress on progress.user_id = member.user_id
        join public.profiles profile on profile.id = member.user_id
        cross join bounds
        cross join lateral jsonb_each(
            case when jsonb_typeof(progress.data -> 'dailySessions') = 'object'
                 then progress.data -> 'dailySessions' else '{}'::jsonb end
        ) day
        cross join lateral (
            select least(1440, coalesce(sum(
                case when value ~ '^[0-9]{1,6}([.][0-9]{1,6})?$' then value::numeric else 0 end
            ), 0)) as minutes
            from jsonb_each_text(
                case when jsonb_typeof(day.value) = 'object' then day.value
                     else jsonb_build_object('total', day.value) end
            )
        ) day_total
        where auth.uid() is not null
          and member.share_display_name
          and day.key between bounds.first_day::text and bounds.today::text
        group by member.user_id, member.alias, profile.display_name
        having round(sum(day_total.minutes)) > 0
    ), ranked as (
        select *, rank() over (order by minutes desc) as place
        from scores
    ), visible as (
        select display_name, mine, minutes, place
        from ranked
        order by minutes desc, alias
        limit 10
    )
    select jsonb_build_object(
        'joined', exists(
            select 1 from public.focus_leaderboard_members
            where user_id = auth.uid() and share_display_name
        ),
        'rows', coalesce((select jsonb_agg(visible order by place, display_name) from visible), '[]'::jsonb),
        'my_place', (select place from ranked where mine),
        'my_minutes', (select minutes from ranked where mine)
    );
$$;

revoke all on function public.set_focus_leaderboard_membership(boolean), public.get_focus_leaderboard() from public, anon;
grant execute on function public.set_focus_leaderboard_membership(boolean), public.get_focus_leaderboard() to authenticated;
