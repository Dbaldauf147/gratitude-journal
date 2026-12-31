-- Books: the reading list behind the Books tab — what's been read, what's
-- being read, and what's still to buy. Full, re-runnable DDL — run it in the
-- Supabase SQL editor.
create table if not exists public.books (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  -- Not unique: a re-read is a second row with its own finish date.
  title text not null,
  category text,
  status text not null default 'To buy'
    check (status in ('To buy', 'Bought', 'Reading', 'Finished', 'Partially Finished', 'Abandoned')),
  rating text check (rating in ('10', 'Great', 'OK', 'Bad')),
  -- When it was finished, or put down for good. Null when that isn't known.
  date_finished date,
  -- Null for books read before the list recorded when they were added.
  date_added date default current_date,
  -- How much was read, for a book not finished: 0.5 is half. Null if unknown.
  portion_read numeric check (portion_read > 0 and portion_read <= 1),
  notes text,
  created_at timestamptz default now() not null
);

create index if not exists idx_books_user_id on public.books(user_id);

alter table public.books enable row level security;

-- Required on this database: default privileges give anon/authenticated only
-- Dxtm on new tables, so without this the app gets "permission denied".
grant select, insert, update, delete on table public.books to authenticated;

drop policy if exists "Users can view their own books" on public.books;
create policy "Users can view their own books"
  on public.books for select using (auth.uid() = user_id);
drop policy if exists "Users can insert their own books" on public.books;
create policy "Users can insert their own books"
  on public.books for insert with check (auth.uid() = user_id);
drop policy if exists "Users can update their own books" on public.books;
create policy "Users can update their own books"
  on public.books for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users can delete their own books" on public.books;
create policy "Users can delete their own books"
  on public.books for delete using (auth.uid() = user_id);

-- Tell the API layer the table exists.
notify pgrst, 'reload schema';
