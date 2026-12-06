-- MO_WA t502 · 가계 자산·현금흐름 (운영 적용은 PM만 — 사전 검증 후)
-- 포트폴리오 '자산·현금흐름': 예금·적금·보험·연금·현금·부동산·기타 자산, 대출(부채),
-- 수입·고정지출·변동지출·저축 항목, 월별 값(시트 칸), 미래 예상 가정값.
-- 추가형·멱등: 새 테이블 5개 + 가드 함수 1개만 만든다. 기존 테이블·정책·함수·데이터는 바꾸지 않는다
-- (보유 positions·portfolio_snapshots·레거시 assets/cashflow_items 등 읽지도 쓰지도 않음). 두 번 실행해도 같은 결과.
-- 쓰기: 웹(authenticated, RLS 자기 행) + MCP(service_role + x-mowa-bot-id, 가드가 봇 신원·소유자 검사).
--       anon 권한 없음. 삭제 권한 없음(Q-01: 항목은 보관 archived_at, 시트 칸 비우기는 값 null).
--       봇은 보관·복원 금지(사용자만). owner_id는 바꿀 수 없다.
-- 금액은 원(KRW) 정수, 0 이상. 월 값은 그 달 1일 날짜(YYYY-MM-01).
-- 롤백: 20261207090000_household_finance.rollback.sql.txt (데이터까지 지워지므로 적용 직후 문제일 때만)

-- 1) 자산·부채 계좌
create table if not exists public.hh_accounts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  kind text not null
    check (kind in ('deposit','savings','insurance','pension','cash','real_estate','other','loan')),
  name text not null check (char_length(btrim(name)) between 1 and 40),
  institution text check (institution is null or char_length(institution) <= 40),
  annual_rate_pct numeric(6,3) check (annual_rate_pct is null or annual_rate_pct between -50 and 100),
  maturity_month date check (maturity_month is null or extract(day from maturity_month) = 1),
  memo text check (memo is null or char_length(memo) <= 200),
  sort_order smallint not null default 0 check (sort_order between 0 and 9999),
  archived_at timestamptz,
  source_bot_id uuid references public.bot_clients(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hh_accounts_owner_id_key unique (owner_id, id)
);
create index if not exists hh_accounts_owner_idx on public.hh_accounts (owner_id, kind, sort_order);

-- 2) 현금흐름 항목(수입·고정지출·변동지출·저축). 예정 금액 + 주기 + 기간.
--    yearly는 start_month의 '월'에 한 번, once는 start_month 한 달만.
create table if not exists public.hh_flows (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  direction text not null check (direction in ('income','fixed','variable','saving')),
  category text not null check (char_length(btrim(category)) between 1 and 20),
  name text not null check (char_length(btrim(name)) between 1 and 40),
  amount numeric(15,0) not null check (amount between 0 and 999999999999999),
  cycle text not null default 'monthly' check (cycle in ('monthly','yearly','once')),
  start_month date not null check (extract(day from start_month) = 1),
  end_month date check (end_month is null or (extract(day from end_month) = 1 and end_month >= start_month)),
  account_id uuid,
  grows boolean not null default true,
  memo text check (memo is null or char_length(memo) <= 200),
  sort_order smallint not null default 0 check (sort_order between 0 and 9999),
  archived_at timestamptz,
  source_bot_id uuid references public.bot_clients(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hh_flows_owner_id_key unique (owner_id, id),
  -- 연결 계좌는 같은 소유자의 계좌만(교차 소유자 차단). account_id가 null이면 검사하지 않는다.
  constraint hh_flows_account_fk foreign key (owner_id, account_id)
    references public.hh_accounts (owner_id, id)
);
create index if not exists hh_flows_owner_idx on public.hh_flows (owner_id, direction, sort_order);

-- 3) 월별 잔액(시트 칸: 계좌 × 월). 값 null = 비운 칸.
create table if not exists public.hh_balances (
  owner_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  month date not null check (extract(day from month) = 1 and month between date '1990-01-01' and date '2100-12-01'),
  balance numeric(15,0) check (balance is null or balance between 0 and 999999999999999),
  note text check (note is null or char_length(note) <= 60),
  source_bot_id uuid references public.bot_clients(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, account_id, month),
  constraint hh_balances_account_fk foreign key (owner_id, account_id)
    references public.hh_accounts (owner_id, id)
);
create index if not exists hh_balances_owner_month_idx on public.hh_balances (owner_id, month);

-- 4) 월별 실제 금액(시트 칸: 현금흐름 항목 × 월). 값 null = 비운 칸(예정 금액만 쓴다).
create table if not exists public.hh_flow_values (
  owner_id uuid not null references auth.users(id) on delete cascade,
  flow_id uuid not null,
  month date not null check (extract(day from month) = 1 and month between date '1990-01-01' and date '2100-12-01'),
  amount numeric(15,0) check (amount is null or amount between 0 and 999999999999999),
  note text check (note is null or char_length(note) <= 60),
  source_bot_id uuid references public.bot_clients(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, flow_id, month),
  constraint hh_flow_values_flow_fk foreign key (owner_id, flow_id)
    references public.hh_flows (owner_id, id)
);
create index if not exists hh_flow_values_owner_month_idx on public.hh_flow_values (owner_id, month);

-- 5) 미래 예상 가정값(소유자당 1행). 모두 연 %. 행이 없으면 화면·MCP가 같은 기본값을 쓴다.
create table if not exists public.hh_settings (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  income_growth_pct numeric(5,2) not null default 3 check (income_growth_pct between -20 and 50),
  inflation_pct numeric(5,2) not null default 2 check (inflation_pct between -10 and 30),
  invest_return_pct numeric(5,2) not null default 5 check (invest_return_pct between -50 and 50),
  deposit_rate_pct numeric(5,2) not null default 3 check (deposit_rate_pct between -50 and 100),
  savings_rate_pct numeric(5,2) not null default 3.5 check (savings_rate_pct between -50 and 100),
  insurance_rate_pct numeric(5,2) not null default 1 check (insurance_rate_pct between -50 and 100),
  pension_rate_pct numeric(5,2) not null default 4 check (pension_rate_pct between -50 and 100),
  cash_rate_pct numeric(5,2) not null default 0 check (cash_rate_pct between -50 and 100),
  real_estate_rate_pct numeric(5,2) not null default 2 check (real_estate_rate_pct between -50 and 100),
  other_rate_pct numeric(5,2) not null default 0 check (other_rate_pct between -50 and 100),
  loan_rate_pct numeric(5,2) not null default 4.5 check (loan_rate_pct between -50 and 100),
  surplus_save_pct numeric(5,2) not null default 100 check (surplus_save_pct between 0 and 100),
  projection_years smallint not null default 10 check (projection_years between 1 and 40),
  include_stocks boolean not null default true,
  source_bot_id uuid references public.bot_clients(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 가드: 사용자 쓰기는 source_bot_id를 비우고(서버가 정하는 칸), 봇 쓰기는 신원·소유자 검사 + 스탬프.
-- 봇: 삭제 금지 · owner_id 불변 · 보관/복원 금지(hh_accounts·hh_flows).
create or replace function public.mowa_hh_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_bot uuid;
begin
  if tg_op = 'DELETE' then
    if public.mowa_is_service() then
      raise exception '[R-PERM-01] bots cannot delete' using errcode = '42501';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and new.owner_id is distinct from old.owner_id then
    raise exception '[R-PERM-01] owner_id is immutable' using errcode = '42501';
  end if;
  if not public.mowa_is_service() then
    new.source_bot_id := null;
    return new;
  end if;
  v_bot := public.mowa_assert_bot_tenant(case when tg_op = 'UPDATE' then old.owner_id else new.owner_id end);
  if tg_table_name in ('hh_accounts', 'hh_flows') then
    if tg_op = 'INSERT' and new.archived_at is not null then
      raise exception '[R-PERM-01] bots cannot archive household items' using errcode = '42501';
    end if;
    if tg_op = 'UPDATE' and new.archived_at is distinct from old.archived_at then
      raise exception '[R-PERM-01] bots cannot archive/restore household items' using errcode = '42501';
    end if;
  end if;
  new.source_bot_id := v_bot;
  return new;
end;
$$;
revoke execute on function public.mowa_hh_guard() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['hh_accounts','hh_flows','hh_balances','hh_flow_values','hh_settings'] loop
    execute format('drop trigger if exists a_%1$s_guard on public.%1$I', t);
    execute format('create trigger a_%1$s_guard before insert or update or delete on public.%1$I
                    for each row execute function public.mowa_hh_guard()', t);
    execute format('drop trigger if exists %1$s_updated_at on public.%1$I', t);
    execute format('create trigger %1$s_updated_at before update on public.%1$I
                    for each row execute function public.set_updated_at()', t);

    -- 권한: anon 없음 · delete/truncate 없음 · authenticated·service_role은 select/insert/update만
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select, insert, update on table public.%I to authenticated, service_role', t);

    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t
                   and policyname = t || '_owner_select') then
      execute format($f$create policy %1$I on public.%2$I for select to authenticated
                       using (owner_id = (select auth.uid()))$f$, t || '_owner_select', t);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t
                   and policyname = t || '_owner_insert') then
      execute format($f$create policy %1$I on public.%2$I for insert to authenticated
                       with check (owner_id = (select auth.uid()))$f$, t || '_owner_insert', t);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t
                   and policyname = t || '_owner_update') then
      execute format($f$create policy %1$I on public.%2$I for update to authenticated
                       using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()))$f$,
                     t || '_owner_update', t);
    end if;
  end loop;
end
$$;

comment on table public.hh_accounts is 't502: household asset/liability accounts (KRW). No delete; archive only (user).';
comment on table public.hh_flows is 't502: household cash-flow items (income/fixed/variable/saving) with planned amount and cycle.';
comment on table public.hh_balances is 't502: month-end balance per account (sheet cell). null = cleared.';
comment on table public.hh_flow_values is 't502: actual monthly amount per cash-flow item (sheet cell). null = cleared.';
comment on table public.hh_settings is 't502: projection assumptions (annual %), one row per owner.';
