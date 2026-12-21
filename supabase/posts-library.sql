-- "My posts": every post the post maker saves or shares is kept here, with
-- its finished pictures and the design needed to open it again, so staff can
-- download it again, make a copy or change it later.
-- Adds one table and one private storage folder. Changes nothing that exists.
-- Safe to run more than once.

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  made_by text default public._my_email(),
  family text not null,                    -- holiday, deal, ask, shop, news
  theme text,
  title text not null default '',           -- the big words, for search
  design jsonb not null,                    -- { v, pages, opts, toys }: enough to open it again
  sources jsonb not null default '{}'::jsonb, -- phone photos used: picture key -> file in storage
  images text[] not null default '{}',      -- the finished pictures, one per page
  thumb_path text,                          -- small picture for the list
  page_count int not null default 1,
  toy_ids text[] not null default '{}',
  quality text
);
create index if not exists posts_created_idx on public.posts (created_at desc);
create index if not exists posts_family_idx on public.posts (family, created_at desc);

alter table public.posts enable row level security;
drop policy if exists "staff see posts" on public.posts;
create policy "staff see posts" on public.posts for select to authenticated using (public.has_role('posts'));
drop policy if exists "staff add posts" on public.posts;
create policy "staff add posts" on public.posts for insert to authenticated with check (public.has_role('posts'));
drop policy if exists "staff change posts" on public.posts;
create policy "staff change posts" on public.posts for update to authenticated using (public.has_role('posts')) with check (public.has_role('posts'));
drop policy if exists "staff delete posts" on public.posts;
create policy "staff delete posts" on public.posts for delete to authenticated using (public.has_role('posts'));

-- Private folder for the pictures: only staff with the posts tick can see or add them.
insert into storage.buckets (id, name, public, file_size_limit)
values ('posts', 'posts', false, 26214400)
on conflict (id) do nothing;
drop policy if exists "staff manage post pictures" on storage.objects;
create policy "staff manage post pictures" on storage.objects for all to authenticated
using (bucket_id = 'posts' and public.has_role('posts'))
with check (bucket_id = 'posts' and public.has_role('posts'));
