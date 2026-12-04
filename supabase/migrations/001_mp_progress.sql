-- Memory Palace cards cloud sync: one save row per user. Run once in Supabase SQL editor.

create table if not exists public.mp_progress (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  save       jsonb not null,
  updated_at timestamptz not null default now(),
  constraint mp_progress_save_is_object check (jsonb_typeof(save) = 'object'),
  constraint mp_progress_save_size check (octet_length(save::text) < 204800)  -- < 200 KB
);

alter table public.mp_progress enable row level security;
alter table public.mp_progress force row level security;

-- Table privileges: nothing for anon; signed-in users may read/insert/update, never delete.
revoke all on public.mp_progress from anon, authenticated;
grant select, insert, update on public.mp_progress to authenticated;

drop policy if exists mp_progress_select_own on public.mp_progress;
drop policy if exists mp_progress_insert_own on public.mp_progress;
drop policy if exists mp_progress_update_own on public.mp_progress;

create policy mp_progress_select_own on public.mp_progress
  for select to authenticated using (user_id = (select auth.uid()));

create policy mp_progress_insert_own on public.mp_progress
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy mp_progress_update_own on public.mp_progress
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- No delete policy and no delete grant: rows go only when the auth user is deleted (cascade).

-- Server-side timestamp so a wrong device clock cannot win the "newest settings" rule.
create or replace function public.mp_progress_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists mp_progress_touch on public.mp_progress;
create trigger mp_progress_touch before insert or update on public.mp_progress
  for each row execute function public.mp_progress_touch();
