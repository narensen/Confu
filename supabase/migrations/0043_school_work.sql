-- School due dates and the tutor's language. Columns only; no new table.
--   school          due dates from a calendar link, a calendar file, Google
--                   Classroom or typed in, with what's done, and the calendar
--                   links themselves (lib/school/store.ts has the shape)
--   tutor_language  the language the tutor answers in; null is English
--
-- Row-level security already limits profiles to its owner. A calendar link is
-- a private address, so nothing else may read this column. Safe to re-run.

alter table public.profiles add column if not exists school jsonb not null default '{}'::jsonb;
alter table public.profiles add column if not exists tutor_language text;

alter table public.profiles drop constraint if exists profiles_school_size;
alter table public.profiles add constraint profiles_school_size check (octet_length(school::text) <= 400000);
alter table public.profiles drop constraint if exists profiles_tutor_language_length;
alter table public.profiles add constraint profiles_tutor_language_length check (char_length(tutor_language) <= 40);

grant update (school, tutor_language) on public.profiles to authenticated;

notify pgrst, 'reload schema';
