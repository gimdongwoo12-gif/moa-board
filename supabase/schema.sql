-- 모아보드 Supabase 데이터베이스 구조 (2026-12-19 기준)
-- Supabase 프로젝트에 적용한 마이그레이션 4개를 순서대로 합친 기록입니다.
-- 새 프로젝트에 같은 구조를 만들려면 SQL Editor에서 이 파일을 한 번에 실행합니다.
-- 이 폴더(supabase/)는 .assetsignore에 있어서 배포 사이트에는 올라가지 않습니다.

-- ===== 1. 테이블 (create_boards_and_cards) =====

create table public.boards (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 100),
  description text check (description is null or char_length(description) <= 300),
  created_at timestamptz not null default now()
);

create table public.cards (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.boards (id) on delete cascade,
  author_name text not null check (char_length(author_name) between 1 and 30),
  content text not null check (char_length(content) between 1 and 500),
  color text not null default 'butter' check (color in ('butter','peach','mint','sky','lilac','paper')),
  image text check (image is null or char_length(image) <= 500),
  created_at timestamptz not null default now()
);

create index boards_owner_created_idx on public.boards (owner, created_at desc);
create index cards_board_created_idx on public.cards (board_id, created_at desc);

-- ===== 2. 권한 규칙 RLS (create_boards_and_cards) =====

alter table public.boards enable row level security;
alter table public.cards enable row level security;

-- boards: 링크를 아는 누구나 읽기, 로그인한 본인 보드만 만들기·수정·삭제
create policy "boards_select_all" on public.boards
  for select to anon, authenticated using (true);
create policy "boards_insert_own" on public.boards
  for insert to authenticated with check (owner = (select auth.uid()));
create policy "boards_update_own" on public.boards
  for update to authenticated
  using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
create policy "boards_delete_own" on public.boards
  for delete to authenticated using (owner = (select auth.uid()));

-- cards: 누구나 읽기·붙이기, 보드 주인만 삭제
create policy "cards_select_all" on public.cards
  for select to anon, authenticated using (true);
create policy "cards_insert_any" on public.cards
  for insert to anon, authenticated with check (true);
create policy "cards_delete_board_owner" on public.cards
  for delete to authenticated
  using (exists (select 1 from public.boards b where b.id = board_id and b.owner = (select auth.uid())));

-- ===== 3. 사진 저장소 (create_card_images_bucket) =====

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('card-images', 'card-images', true, 1048576, array['image/jpeg'])
on conflict (id) do nothing;

-- 누구나 사진을 올릴 수 있다. 읽기는 공개 주소로 되고, 목록·덮어쓰기는 API로 안 된다
create policy "card_images_insert_any" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'card-images');

-- ===== 3.5 카드 도배 제한 (cards_flood_limit) =====
-- 한 보드에는 1분에 새 카드 60장, 전체 1000장까지만 붙는다.
-- 로그인 없는 방문자는 구별할 수 없어서 보드 단위로 제한한다. 도배를 늦출 뿐 완벽한 방어는 아니다.

create or replace function public.limit_card_flood()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select count(*) from public.cards
        where board_id = new.board_id and created_at > now() - interval '1 minute') >= 60 then
    raise exception 'card_rate_limit: too many cards on this board in the last minute'
      using errcode = 'P0001';
  end if;
  if (select count(*) from public.cards where board_id = new.board_id) >= 1000 then
    raise exception 'card_board_full: this board already has 1000 cards'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger cards_limit_flood
  before insert on public.cards
  for each row execute function public.limit_card_flood();

-- ===== 3.6 사진 주소 제한 (cards_image_url_prefix) =====
-- 카드의 사진 주소는 이 프로젝트의 card-images 저장소 주소만 받는다 (다른 사이트 그림 끼워 넣기 방지)

alter table public.cards
  add constraint cards_image_url_prefix
  check (image is null or image like 'https://fikbsakmilpevbgpozhq.supabase.co/storage/v1/object/public/card-images/%');

-- ===== 4. 실시간과 사진 정리 (cards_realtime_and_image_cleanup, card_images_owner_select_for_delete) =====

-- 카드를 붙이거나 지우면 보드를 보고 있는 모두에게 바로 알린다
alter publication supabase_realtime add table public.cards;

-- 보드 주인은 자기 보드 폴더(<board_id>/<파일>)의 사진을 볼 수 있고 지울 수 있다.
-- 저장소는 지우기 전에 파일이 "보이는지" 먼저 확인하므로 조회 정책이 같이 필요하다
create policy "card_images_select_board_owner" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'card-images'
    and exists (
      select 1 from public.boards b
      where b.id::text = (storage.foldername(name))[1]
        and b.owner = (select auth.uid())
    )
  );

create policy "card_images_delete_board_owner" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'card-images'
    and exists (
      select 1 from public.boards b
      where b.id::text = (storage.foldername(name))[1]
        and b.owner = (select auth.uid())
    )
  );
