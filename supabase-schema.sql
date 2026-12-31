-- Gratitude Journal Database Schema
-- Run this in the Supabase SQL Editor (supabase.com → your project → SQL Editor)

-- Create the gratitude entries table
create table if not exists gratitude_entries (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  grateful_1 text not null,
  grateful_2 text not null,
  grateful_3 text not null,
  created_at timestamptz default now() not null
);

-- Index for fast user lookups
create index if not exists idx_gratitude_user_id on gratitude_entries(user_id);
create index if not exists idx_gratitude_created_at on gratitude_entries(created_at desc);

-- Row Level Security: users can only see/edit their own entries
alter table gratitude_entries enable row level security;

create policy "Users can view their own entries"
  on gratitude_entries for select
  using (auth.uid() = user_id);

create policy "Users can insert their own entries"
  on gratitude_entries for insert
  with check (auth.uid() = user_id);

create policy "Users can delete their own entries"
  on gratitude_entries for delete
  using (auth.uid() = user_id);

-- Editing an entry (text or its date) needs this; the live database has had it
-- for a while, this file just never recorded it.
create policy "Users can update their own entries"
  on gratitude_entries for update
  using (auth.uid() = user_id);

-- Quotes (calendar-sourced; track which ones the user keeps vs dismisses)
create table if not exists public.quotes (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  text text not null,
  author text,
  approved boolean default false not null,
  dismissed boolean default false not null,
  shown_at timestamptz default now() not null,
  created_at timestamptz default now() not null
);

create index if not exists idx_quotes_user_id on public.quotes(user_id);

alter table public.quotes enable row level security;

create policy "Users can view their own quotes"
  on public.quotes for select using (auth.uid() = user_id);

create policy "Users can insert their own quotes"
  on public.quotes for insert with check (auth.uid() = user_id);

create policy "Users can update their own quotes"
  on public.quotes for update using (auth.uid() = user_id);

create policy "Users can delete their own quotes"
  on public.quotes for delete using (auth.uid() = user_id);

-- Quote edits: the user's own wording for a day of the quote calendar.
-- The calendar is a read-only iCal feed, so an edit can't be written back to
-- it; instead a row here replaces that day's feed quote wherever it's shown
-- (/api/quote/today, the Quotes tab). `day` is MM-DD, matching how the feed is
-- read: the same edit applies every year. An edit on an empty day fills it.
-- Safe to run on its own, and to re-run. Run just this block: the file as a
-- whole stops at the first policy that already exists and rolls back.
create table if not exists public.quote_edits (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  day text not null check (day ~ '^[0-1][0-9]-[0-3][0-9]$'),
  quote text not null,
  author text,
  updated_at timestamptz default now() not null,
  unique (user_id, day)
);

alter table public.quote_edits enable row level security;

-- Newer Supabase projects don't grant the API roles access to a table made in
-- SQL, and RLS policies alone then fail with "permission denied". The policies
-- below still limit each account to its own rows.
grant select, insert, update, delete on public.quote_edits to authenticated;

drop policy if exists "Users can view their own quote edits" on public.quote_edits;
create policy "Users can view their own quote edits"
  on public.quote_edits for select using (auth.uid() = user_id);

drop policy if exists "Users can insert their own quote edits" on public.quote_edits;
create policy "Users can insert their own quote edits"
  on public.quote_edits for insert with check (auth.uid() = user_id);

drop policy if exists "Users can update their own quote edits" on public.quote_edits;
create policy "Users can update their own quote edits"
  on public.quote_edits for update using (auth.uid() = user_id);

drop policy if exists "Users can delete their own quote edits" on public.quote_edits;
create policy "Users can delete their own quote edits"
  on public.quote_edits for delete using (auth.uid() = user_id);

-- Tell the API layer the table exists; without this it can keep answering
-- "table not found" for a while after the create.
notify pgrst, 'reload schema';

-- Jokes (imported from a Google Calendar export, then rated by hand).
-- `rating` is null until reviewed, which is what the review queue looks for.
create table if not exists public.jokes (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  text text not null,
  punchline text,
  rating text check (rating in ('sfw', 'nsfw')),
  -- The calendar event's UID, so re-importing the same file doesn't duplicate.
  uid text,
  event_date date,
  created_at timestamptz default now() not null
);

create index if not exists idx_jokes_user_id on public.jokes(user_id);
create index if not exists idx_jokes_rating on public.jokes(user_id, rating);

-- One row per calendar event per user. Postgres treats nulls as distinct, so
-- this constrains only the events that actually carried a UID.
create unique index if not exists idx_jokes_user_uid on public.jokes(user_id, uid);

alter table public.jokes enable row level security;

-- Required: this database's default privileges give anon/authenticated only
-- Dxtm on new tables, so without this the app gets "permission denied for
-- table jokes" despite correct RLS. See scripts/create-jokes-table.sql.
grant select, insert, update, delete on table public.jokes to authenticated;

create policy "Users can view their own jokes"
  on public.jokes for select using (auth.uid() = user_id);

create policy "Users can insert their own jokes"
  on public.jokes for insert with check (auth.uid() = user_id);

create policy "Users can update their own jokes"
  on public.jokes for update using (auth.uid() = user_id);

create policy "Users can delete their own jokes"
  on public.jokes for delete using (auth.uid() = user_id);

-- Affirmations (the daily-view card; same shape as quotes, minus the author).
-- This table was missing for a long time while the code queried it, so the
-- feature silently saved nothing. See scripts/repair-quotes-and-affirmations.sql.
create table if not exists public.affirmations (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  text text not null,
  approved boolean default false not null,
  dismissed boolean default false not null,
  shown_at timestamptz default now() not null,
  created_at timestamptz default now() not null
);

create index if not exists idx_affirmations_user_id on public.affirmations(user_id);
create index if not exists idx_affirmations_shown_at on public.affirmations(user_id, shown_at desc);

alter table public.affirmations enable row level security;

-- Required on this database: default privileges give anon/authenticated only
-- Dxtm on new tables, so without this the app gets "permission denied".
grant select, insert, update, delete on table public.affirmations to authenticated;
grant select, insert, update, delete on table public.quotes to authenticated;

create policy "Users can view their own affirmations"
  on public.affirmations for select using (auth.uid() = user_id);
create policy "Users can insert their own affirmations"
  on public.affirmations for insert with check (auth.uid() = user_id);
create policy "Users can update their own affirmations"
  on public.affirmations for update using (auth.uid() = user_id);
create policy "Users can delete their own affirmations"
  on public.affirmations for delete using (auth.uid() = user_id);

-- Daily photos/videos (private `daily-media` storage bucket, one folder per
-- user per local day) and dad-joke rulings. Full, re-runnable DDL — bucket,
-- storage policies, table, grant and policies — is in
-- scripts/create-daily-media-and-dad-jokes.sql.

-- Meditation completions (one row per session played to the end; exported to
-- Prep Day by /api/gratitude-today). Kept in its own re-runnable script:
-- scripts/create-meditation-completions.sql

-- Books (the reading list on the Books tab). Kept in its own re-runnable
-- script: scripts/create-books.sql
