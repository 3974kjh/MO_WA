-- MO_WA 목표 전략 G5: 계획 저장 표 goal_plans · goal_plan_revisions · 초안(미적용)
-- 계획: /workspace/mo_wa/plans/goal-strategy-plan.md §G5, §6 DB 변경 초안(D7·D8·D11)
-- 적용: PM만, 사용자 명시 승인 뒤 Supabase MCP apply_migration(project mtavwzoukrhyeipizcsz). 17:30–18:30 KST 금지.
-- 롤백: 20261220090000_goal_plans.rollback.sql.txt
--
-- - 새 표 두 개만 만든다. positions·journal_entries 등 기존 표·정책·함수는 바꾸지 않는다(journal_entries는 FK로 참조만, 쓰지 않음).
-- - 화면(authenticated, RLS 자기 행)만 goal_plans를 쓴다: select·insert·update. 삭제 권한은 주지 않는다(보관은 status/archived_at).
-- - 낙관적 버전: 앱이 update ... where version = 읽은 버전 으로 저장 → 0행이면 409. version은 트리거가 1부터 1씩 올린다(앱 값 무시).
-- - 저장할 때마다 goal_plan_revisions에 스냅샷 1행(트리거, security definer). 사용자는 revisions를 읽기만 한다(직접 insert·update·delete 불가).
-- - 계획 본문(규칙·비용·가정·종목)은 검증된 JSONB(D11): 앱 서버 zod + DB 모양·크기 안전망. schema_version 필수.
-- - locked_until(분기 잠금, D7)은 G10이 쓴다. G5는 칸만 만든다.
-- - 봇(service_role)은 G5에서 이 표를 쓰지 않는다(G6에서 읽기·점검 표 별도).
-- - 재실행 안전: if not exists / 이름으로 존재 확인.

do $$
begin
  perform set_config('lock_timeout', '3s', true);
  perform set_config('statement_timeout', '60s', true);
end
$$;

create table if not exists public.goal_plans (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  status text not null default 'active',
  target_date date not null,
  target_kind text not null,
  target_value numeric(18,4) not null,
  start_amount numeric(18,0) not null,
  monthly_amount numeric(18,0) not null,
  max_drawdown_pct numeric(6,3),
  strategy_key text,
  schema_version smallint not null default 1,
  instruments jsonb not null default '[]'::jsonb,
  cost_profile jsonb not null default '{}'::jsonb,
  rules jsonb not null default '{}'::jsonb,
  assumptions jsonb not null default '{}'::jsonb,
  last_result jsonb not null default '{}'::jsonb,
  locked_until date,
  version integer not null default 1,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint goal_plans_owner_id_uniq unique (owner_id, id),
  constraint goal_plans_title_len check (char_length(btrim(title)) between 1 and 40),
  constraint goal_plans_status check (status in ('draft','active','archived')),
  constraint goal_plans_target_kind check (target_kind in ('amount','annual_return','total_return')),
  constraint goal_plans_target_value check (target_value between -100 and 1000000000000000),
  constraint goal_plans_amounts check (
    start_amount between 0 and 1000000000000000 and monthly_amount between 0 and 1000000000000000),
  constraint goal_plans_mdd check (max_drawdown_pct is null or max_drawdown_pct between 0 and 100),
  constraint goal_plans_strategy check (strategy_key is null or strategy_key in ('lump','dca','core_satellite')),
  constraint goal_plans_schema_version check (schema_version between 1 and 99),
  constraint goal_plans_version check (version >= 1),
  constraint goal_plans_archived check ((status = 'archived') = (archived_at is not null)),
  constraint goal_plans_json_objects check (
    jsonb_typeof(instruments) = 'array' and jsonb_typeof(cost_profile) = 'object'
    and jsonb_typeof(rules) = 'object' and jsonb_typeof(assumptions) = 'object'
    and jsonb_typeof(last_result) = 'object'),
  constraint goal_plans_json_size check (
    octet_length(instruments::text) <= 8192 and octet_length(rules::text) <= 16384
    and octet_length(cost_profile::text) <= 4096 and octet_length(assumptions::text) <= 16384
    and octet_length(last_result::text) <= 4096)
);

comment on table public.goal_plans is
  'G5 목표 전략 계획(사용자 1인 활성 1개). 본문은 검증된 JSONB(schema_version), 저장마다 goal_plan_revisions 스냅샷. 낙관적 version.';

create index if not exists goal_plans_owner_status_idx on public.goal_plans (owner_id, status);
-- 활성 계획은 사용자당 1개(두 탭에서 동시에 '새 계획'을 저장하면 하나는 23505 → 앱이 409로 돌려준다)
create unique index if not exists goal_plans_one_active_idx on public.goal_plans (owner_id) where status = 'active';

create table if not exists public.goal_plan_revisions (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  plan_id uuid not null,
  version integer not null,
  snapshot jsonb not null,
  reason text,
  journal_entry_id uuid references public.journal_entries(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint goal_plan_revisions_plan_fk foreign key (owner_id, plan_id)
    references public.goal_plans (owner_id, id) on delete cascade,
  constraint goal_plan_revisions_plan_version unique (plan_id, version),
  constraint goal_plan_revisions_snapshot check (
    jsonb_typeof(snapshot) = 'object' and octet_length(snapshot::text) <= 49152),
  constraint goal_plan_revisions_reason check (reason is null or char_length(reason) <= 500)
);

comment on table public.goal_plan_revisions is
  'G5 목표 전략 계획 변경 이력: goal_plans 저장마다 트리거가 1행(그때의 행 전체 스냅샷). 사용자는 읽기만.';

-- 버전·소유자 고정(앱이 보낸 version·owner_id·id·created_at 변경은 무시하거나 거부)
create or replace function public.goal_plans_before_write()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.version := 1;
    new.created_at := now();
    new.updated_at := now();
    return new;
  end if;
  if new.id is distinct from old.id or new.owner_id is distinct from old.owner_id then
    raise exception '[R-PERM-02] goal_plans id/owner_id cannot change' using errcode = '42501';
  end if;
  new.version := old.version + 1;
  new.created_at := old.created_at;
  new.updated_at := now();
  return new;
end
$$;

-- 저장마다 스냅샷 1행. security definer: 사용자에게 revisions insert 권한을 주지 않고도 기록(직접 위조 불가).
create or replace function public.goal_plans_after_write()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.goal_plan_revisions (owner_id, plan_id, version, snapshot)
  values (new.owner_id, new.id, new.version, to_jsonb(new) - 'last_result');
  return null;
end
$$;
revoke all on function public.goal_plans_after_write() from public;
revoke all on function public.goal_plans_before_write() from public;

do $$
begin
  if not exists (select 1 from pg_trigger where tgrelid = 'public.goal_plans'::regclass
                 and tgname = 'a_goal_plans_before_write') then
    create trigger a_goal_plans_before_write before insert or update on public.goal_plans
      for each row execute function public.goal_plans_before_write();
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.goal_plans'::regclass
                 and tgname = 'z_goal_plans_revision') then
    create trigger z_goal_plans_revision after insert or update on public.goal_plans
      for each row execute function public.goal_plans_after_write();
  end if;
end
$$;

alter table public.goal_plans enable row level security;
alter table public.goal_plan_revisions enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'goal_plans'
                 and policyname = 'goal_plans_owner_select') then
    create policy goal_plans_owner_select on public.goal_plans
      for select to authenticated using (owner_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'goal_plans'
                 and policyname = 'goal_plans_owner_insert') then
    create policy goal_plans_owner_insert on public.goal_plans
      for insert to authenticated with check (owner_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'goal_plans'
                 and policyname = 'goal_plans_owner_update') then
    create policy goal_plans_owner_update on public.goal_plans
      for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'goal_plan_revisions'
                 and policyname = 'goal_plan_revisions_owner_select') then
    create policy goal_plan_revisions_owner_select on public.goal_plan_revisions
      for select to authenticated using (owner_id = auth.uid());
  end if;
end
$$;

revoke all on public.goal_plans from anon;
revoke all on public.goal_plan_revisions from anon;
revoke all on public.goal_plans from authenticated;
revoke all on public.goal_plan_revisions from authenticated;
grant select, insert, update on public.goal_plans to authenticated;
grant select on public.goal_plan_revisions to authenticated;
