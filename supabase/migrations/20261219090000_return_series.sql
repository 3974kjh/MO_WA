-- MO_WA 목표 전략 G7b: 과거 월말 시계열 표 return_series · 초안(미적용)
-- 계획: /workspace/mo_wa/plans/goal-strategy-plan.md §G7-G8 (N1·N5 확정 12/18 00:19)
-- 적용: PM만, 사용자 명시 승인 뒤 Supabase MCP apply_migration(project mtavwzoukrhyeipizcsz). 17:30–18:30 KST 금지.
--       승인은 N5대로 한 번에 묶는다: 이 SQL + returns:write scope 부여(grant_returns_write_scope.sql.txt) + 07:10 루틴.
-- 롤백: 20261219090000_return_series.rollback.sql.txt
--
-- - 새 표 하나만 만든다. positions 등 보유 데이터와 다른 표는 건드리지 않는다.
-- - 쓰기: MCP upsert_return_series(scope returns:write) → service_role 경로만. 화면(authenticated)은 자기 행 select만.
-- - 봇 가드: 기존 mowa_bot_row_guard(삭제 금지, 자기가 만든 행만 수정, source_bot_id = 호출 봇) 그대로.
-- - 크기: levels는 1990~면 약 450칸. 앱(zod)은 compact JSON 16KB 상한, DB는 jsonb::text 공백을 감안해 24KB 안전망.
-- - 재실행 안전: if not exists / 이름으로 존재 확인.

do $$
begin
  perform set_config('lock_timeout', '3s', true);
  perform set_config('statement_timeout', '60s', true);
end
$$;

create table if not exists public.return_series (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  series_key text not null,
  name text not null,
  asset_class text not null,
  market text not null,
  currency text not null,
  basis text not null,
  dividends_included boolean not null,
  first_month date not null,
  last_month date not null,
  levels jsonb not null,
  source jsonb not null,
  quality jsonb not null,
  sha256 text not null,
  fetched_at timestamptz not null,
  source_bot_id uuid references public.bot_clients(id),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint return_series_owner_key unique (owner_id, series_key),
  constraint return_series_key_fmt check (series_key ~ '^(KRX|US|IDX|FX):[A-Z0-9^.\-]{1,20}$'),
  constraint return_series_name_len check (char_length(name) between 1 and 80),
  constraint return_series_asset_class check (asset_class in ('stock','etf','index','fx')),
  constraint return_series_market_len check (char_length(market) between 1 and 16),
  constraint return_series_currency check (currency in ('KRW','USD')),
  constraint return_series_basis check (basis in ('total_return','price')),
  constraint return_series_krx_no_div check (not (series_key like 'KRX:%' and dividends_included)),
  constraint return_series_months check (
    extract(day from first_month) = 1 and extract(day from last_month) = 1 and last_month >= first_month),
  constraint return_series_levels_shape check (
    jsonb_typeof(levels) = 'array'
    and jsonb_array_length(levels) between 2 and 1200
    and octet_length(levels::text) <= 24576),
  constraint return_series_levels_len check (
    jsonb_array_length(levels) =
      ((extract(year from last_month) - extract(year from first_month)) * 12
       + extract(month from last_month) - extract(month from first_month) + 1)::int),
  constraint return_series_source_shape check (jsonb_typeof(source) = 'object' and octet_length(source::text) <= 4096),
  constraint return_series_quality_shape check (jsonb_typeof(quality) = 'object' and octet_length(quality::text) <= 32768),
  constraint return_series_sha check (sha256 ~ '^[0-9a-f]{64}$')
);

comment on table public.return_series is
  'G7b 목표 전략: FDR 박스 배치가 올리는 월말 수준값(빠진 달 null, 보간 금지). 국내 종목·ETF는 KRX 정규장 종가, 배당 미포함.';

alter table public.return_series enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'return_series'
                 and policyname = 'return_series_owner_select') then
    create policy return_series_owner_select on public.return_series
      for select to authenticated using (owner_id = auth.uid());
  end if;
end
$$;

revoke all on public.return_series from anon;
revoke all on public.return_series from authenticated;
grant select on public.return_series to authenticated;

do $$
begin
  if not exists (select 1 from pg_trigger where tgrelid = 'public.return_series'::regclass
                 and tgname = 'a_return_series_bot_guard') then
    create trigger a_return_series_bot_guard before insert or update or delete on public.return_series
      for each row execute function public.mowa_bot_row_guard();
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.return_series'::regclass
                 and tgname = 'z_return_series_updated_at') then
    create trigger z_return_series_updated_at before update on public.return_series
      for each row execute function public.set_updated_at();
  end if;
end
$$;
