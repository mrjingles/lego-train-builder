-- Community schema: profiles, layouts (with forks), ratings, comments
create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  username text unique not null check (char_length(username) between 3 and 30),
  avatar_url text,
  created_at timestamptz not null default now()
);

create table public.layouts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  description text default '' check (char_length(description) <= 4000),
  data jsonb not null,
  piece_count int not null default 0,
  is_public boolean not null default false,
  forked_from uuid references public.layouts on delete set null,
  thumbnail_svg text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.layouts (owner_id);
create index on public.layouts (is_public, updated_at desc);
create index on public.layouts (forked_from);

create table public.ratings (
  layout_id uuid references public.layouts on delete cascade,
  user_id uuid references public.profiles on delete cascade,
  stars smallint not null check (stars between 1 and 5),
  created_at timestamptz not null default now(),
  primary key (layout_id, user_id)
);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  layout_id uuid not null references public.layouts on delete cascade,
  user_id uuid not null references public.profiles on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index on public.comments (layout_id, created_at);

create view public.layout_stats with (security_invoker = true) as
select l.id as layout_id,
       coalesce(avg(r.stars), 0)::numeric(3,2) as avg_stars,
       count(distinct r.user_id) as rating_count,
       (select count(*) from public.comments c where c.layout_id = l.id) as comment_count,
       (select count(*) from public.layouts f where f.forked_from = l.id and f.is_public) as fork_count
from public.layouts l left join public.ratings r on r.layout_id = l.id
group by l.id;

-- RLS
alter table public.profiles enable row level security;
alter table public.layouts enable row level security;
alter table public.ratings enable row level security;
alter table public.comments enable row level security;

create policy "profiles readable" on public.profiles for select using (true);
create policy "own profile insert" on public.profiles for insert with check ((select auth.uid()) = id);
create policy "own profile update" on public.profiles for update using ((select auth.uid()) = id);

create policy "public or own layouts readable" on public.layouts for select using (is_public or owner_id = (select auth.uid()));
create policy "own layouts insert" on public.layouts for insert with check (owner_id = (select auth.uid()));
create policy "own layouts update" on public.layouts for update using (owner_id = (select auth.uid()));
create policy "own layouts delete" on public.layouts for delete using (owner_id = (select auth.uid()));

create policy "ratings readable" on public.ratings for select using (true);
create policy "rate public layouts" on public.ratings for insert with check (
  user_id = (select auth.uid()) and exists (select 1 from public.layouts l where l.id = layout_id and l.is_public and l.owner_id <> (select auth.uid())));
create policy "update own rating" on public.ratings for update using (user_id = (select auth.uid()));
create policy "delete own rating" on public.ratings for delete using (user_id = (select auth.uid()));

create policy "comments readable on visible layouts" on public.comments for select using (
  exists (select 1 from public.layouts l where l.id = layout_id and (l.is_public or l.owner_id = (select auth.uid()))));
create policy "comment on public layouts" on public.comments for insert with check (
  user_id = (select auth.uid()) and exists (select 1 from public.layouts l where l.id = layout_id and l.is_public));
create policy "delete own comment" on public.comments for delete using (
  user_id = (select auth.uid()) or exists (select 1 from public.layouts l where l.id = layout_id and l.owner_id = (select auth.uid())));

-- auto profile on sign-up
create function public.handle_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, username)
  values (new.id, coalesce(new.raw_user_meta_data->>'username', 'user_' || substr(new.id::text, 1, 8)));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

create function public.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;
create trigger layouts_touch before update on public.layouts for each row execute function public.touch_updated_at();
