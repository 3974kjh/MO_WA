-- MO_WA t520u · 부동산 '그날 기준 없어진 매물' 판별 (운영 적용은 PM만 — 사전 검증 후)
-- 규칙: 지우지 않는다. 카테고리(관심 단지·청약)마다 봇이 '그날 찾은 전체 목록'을 올리고 완료 표시(re_sync_runs)를 남긴다.
--       항목의 last_seen_date < 그 카테고리의 가장 최근 완료일(as_of)이면 '없어진 매물'. 다시 나타나면 last_seen_date가 갱신돼 되돌아온다.
-- 추가형·멱등: 열 2개 + 새 테이블 1개 + 인덱스 1개. 기존 행·정책·함수·보유(positions 등) 데이터는 바꾸지 않는다.
--   기존 re_complexes 97행의 last_seen_date는 null(알 수 없음) 그대로 둔다 — 첫 완료 동기화 전에는 아무것도 '없어짐'으로 보지 않는다.
-- 쓰기: MCP(service_role + x-mowa-bot-id, 스냅샷류 가드: 덮어쓰기 허용·삭제 금지·source_bot_id 강제). 웹은 읽기만.
-- 롤백: 20261208130000_realestate_sync.rollback.sql.txt

alter table public.re_complexes add column if not exists last_seen_date date;
alter table public.re_subscriptions add column if not exists last_seen_date date;

create table if not exists public.re_sync_runs (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  category text not null check (category in ('complexes','subscriptions')),
  as_of date not null,
  item_count integer not null check (item_count > 0),
  completed_at timestamptz not null default now(),
  source_bot_id uuid references public.bot_clients(id) on delete set null,
  constraint re_sync_runs_key unique (owner_id, category, as_of)
);
create index if not exists re_sync_runs_latest_idx on public.re_sync_runs (owner_id, category, as_of desc);

-- 봇 upsert(onConflict에 owner_id 필수)용: 기존 unique (complex_id, as_of)와 같은 의미의 소유자 포함 키
create unique index if not exists re_complex_snapshots_owner_key
  on public.re_complex_snapshots (owner_id, complex_id, as_of);

alter table public.re_sync_runs enable row level security;
revoke all on table public.re_sync_runs from public, anon, authenticated, service_role;
grant select on table public.re_sync_runs to authenticated;
grant select, insert, update on table public.re_sync_runs to service_role;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 're_sync_runs'
                 and policyname = 're_sync_runs_owner_select') then
    create policy re_sync_runs_owner_select on public.re_sync_runs for select to authenticated
      using (owner_id = (select auth.uid()));
  end if;
end
$$;

drop trigger if exists a_re_sync_runs_bot_guard on public.re_sync_runs;
create trigger a_re_sync_runs_bot_guard before insert or update or delete on public.re_sync_runs
  for each row execute function public.mowa_bot_stamp_guard();

comment on table public.re_sync_runs is 't520u: 부동산 카테고리별 일일 전체 목록 동기화 완료 기록. 없어진 매물 판별 기준(last_seen_date < 최신 as_of).';
comment on column public.re_complexes.last_seen_date is 't520u: 봇이 마지막으로 찾은 날짜(KST). null = 동기화 전/알 수 없음.';
comment on column public.re_subscriptions.last_seen_date is 't520u: 봇이 마지막으로 찾은 날짜(KST). null = 동기화 전/알 수 없음.';
