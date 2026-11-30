-- MO_WA bundle 5b · stock_profiles (운영 적용은 PM만 — 공식 사전 리뷰 PASS 후)
-- 종목 상세(finance-manager 대시보드 종목 패널)의 구조화 최신본. 종목당 1행(latest-only, PM 결정 ③).
-- 추가형·멱등: 기존 테이블·정책·함수는 바꾸지 않는다(기존 트리거 함수만 재사용). 두 번 실행해도 같은 결과.
-- 쓰기: MCP upsert_stock_profile(service_role + x-mowa-bot-id) 한 경로만. 웹(authenticated)은 자기 행 읽기만.
--       anon 권한 없음. 삭제 경로 없음(봇 삭제는 mowa_bot_stamp_guard가 거부, service_role에 delete 권한 없음).
-- 원칙: HTML/SVG 저장 금지 — payload는 숫자·짧은 평문·고정 키 JSON(서버 zod가 키·길이·형식·'<태그' 검사).
-- 롤백: 20261201090000_stock_profiles.rollback.sql

create table if not exists public.stock_profiles (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  instrument_id uuid not null references public.instruments(id) on delete cascade,
  as_of date not null,                                  -- 데이터 기준일(KST 거래일)
  generated_at timestamptz not null,                    -- 송신 측 생성 시각(오래됨 판정 기준)
  schema_version smallint not null default 1 check (schema_version between 1 and 99),
  payload jsonb not null,                               -- 송신 원본(검증·정규화 후)
  summary jsonb not null default '{}'::jsonb,           -- 서버 계산 요약(보드용: 스탠스·12M 지수 대비) — payload를 읽지 않게
  payload_sha256 text not null,                         -- 서버가 계산(정규화 JSON) — 같은 as_of + 같은 값 재전송은 no-op
  source text not null default 'fm:stock-profile' check (char_length(source) between 1 and 40),
  source_bot_id uuid references public.bot_clients(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint stock_profiles_payload_object check (jsonb_typeof(payload) = 'object'),
  constraint stock_profiles_payload_size check (octet_length(payload::text) <= 98304),   -- 96KB 상한
  constraint stock_profiles_summary_object check (jsonb_typeof(summary) = 'object'),
  constraint stock_profiles_summary_size check (octet_length(summary::text) <= 2048),
  constraint stock_profiles_sha_format check (payload_sha256 ~ '^[0-9a-f]{64}$'),
  constraint stock_profiles_one_per_instrument unique (instrument_id)                    -- 종목별 최신본 1행
);

create index if not exists stock_profiles_owner_asof_idx on public.stock_profiles (owner_id, as_of desc);

-- 트리거(기존 함수 재사용): 종목 소유자 일치(cross-tenant 차단), 봇 스탬프·삭제 금지·owner 불변, updated_at
drop trigger if exists stock_profiles_instrument_owner on public.stock_profiles;
create trigger stock_profiles_instrument_owner before insert or update of owner_id, instrument_id on public.stock_profiles
  for each row execute function public.mowa_instrument_owner_guard();
drop trigger if exists a_stock_profiles_bot_guard on public.stock_profiles;
create trigger a_stock_profiles_bot_guard before insert or update or delete on public.stock_profiles
  for each row execute function public.mowa_bot_stamp_guard();
drop trigger if exists stock_profiles_updated_at on public.stock_profiles;
create trigger stock_profiles_updated_at before update on public.stock_profiles
  for each row execute function public.set_updated_at();

-- 권한: anon 없음, authenticated 읽기만(자기 행, RLS), service_role는 select/insert/update만(delete·truncate 없음)
alter table public.stock_profiles enable row level security;
revoke all on table public.stock_profiles from public, anon, authenticated, service_role;
grant select on table public.stock_profiles to authenticated;
grant select, insert, update on table public.stock_profiles to service_role;
revoke all on sequence public.stock_profiles_id_seq from public, anon, authenticated, service_role;
grant usage on sequence public.stock_profiles_id_seq to service_role;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'stock_profiles'
                 and policyname = 'stock_profiles_owner_select') then
    create policy stock_profiles_owner_select on public.stock_profiles for select to authenticated
      using (owner_id = (select auth.uid()));
  end if;
end
$$;

comment on table public.stock_profiles is
  'bundle5b: per-instrument latest structured stock panel (no HTML/SVG). Written only by MCP upsert_stock_profile.';
