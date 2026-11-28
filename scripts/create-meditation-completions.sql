-- Meditation completions: one row each time a session on the Meditations tab
-- plays through to the end. Read by /api/gratitude-today (service role) so Prep
-- Day can mark its Meditation habit done. Full, re-runnable DDL — run it in the
-- Supabase SQL editor.
create table if not exists public.meditation_completions (
  -- Generated on the device, so a completion queued offline and retried later
  -- lands once rather than twice.
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  meditation_id text not null,
  length_minutes integer,
  -- When the audio actually ended (device clock) — not when the row arrived,
  -- which for an offline session can be a day later.
  completed_at timestamptz default now() not null,
  created_at timestamptz default now() not null
);

create index if not exists idx_meditation_completions_user_completed
  on public.meditation_completions(user_id, completed_at desc);

alter table public.meditation_completions enable row level security;

-- Required on this database: default privileges give anon/authenticated only
-- Dxtm on new tables, so without this the app gets "permission denied".
grant select, insert on table public.meditation_completions to authenticated;
grant select on table public.meditation_completions to service_role;

drop policy if exists "Users can view their own meditation completions" on public.meditation_completions;
create policy "Users can view their own meditation completions"
  on public.meditation_completions for select using (auth.uid() = user_id);
drop policy if exists "Users can insert their own meditation completions" on public.meditation_completions;
create policy "Users can insert their own meditation completions"
  on public.meditation_completions for insert with check (auth.uid() = user_id);
