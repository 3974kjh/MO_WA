-- MO_WA 목표 전략 G14b: 목표 카드 다중 저장 · 4가지 상태(비활성화/AI 점검 대기중/AI 점검 완료/추적중) · AI 점검 완료 자동 전환 · 초안(미적용)
-- 선행: 20261220090000_goal_plans.sql(G5) → 20261221090000_goal_plan_checks.sql(G6) → 20261222090000_goal_plan_lock.sql(G10).
-- 적용: PM만, 사용자 명시 승인 뒤 Supabase MCP apply_migration. 17:30–18:30 KST 금지.
-- 롤백: 20261223090000_goal_plan_states.rollback.sql.txt
--
-- - goal_plans.status를 4상태(inactive / pending_review / reviewed / tracking) + archived로 확장한다.
-- - 소유자당 tracking 상태는 최대 1건(goal_plans_one_tracking_idx 부분 고유 색인).
-- - 새 목표 저장 기본 상태는 pending_review.
-- - 봇 점검(goal_plan_checks, source_bot_id is not null)은 inactive/archived 계획에 거부하고,
--   기록 완료 시 AFTER INSERT 트리거가 ai_reviewed_version 갱신 + pending_review → reviewed 자동 전환한다.
-- - tracking 전환은 reviewed 상태에서만 허용하며, activate_goal_plan_tracking(p_plan_id)가
--   기존 tracking 카드를 원자적으로 reviewed로 내린 뒤 대상 카드를 tracking으로 올린다.
-- - 기존 보안 불변식(RLS, service_role의 goal_plans 직접 쓰기 금지, search_path 고정, REVOKE EXECUTE) 및
--   positions·journal_entries·return_series는 일절 건드리지 않는다.

do $$
begin
  perform set_config('lock_timeout', '3s', true);
  perform set_config('statement_timeout', '60s', true);
  if to_regclass('public.goal_plans') is null or to_regclass('public.goal_plan_checks') is null then
    raise exception 'G14b requires G5 (goal_plans) and G6 (goal_plan_checks) first';
  end if;
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'goal_plans' and column_name = 'change_kind'
  ) then
    raise exception 'G14b requires G10 (goal_plan_lock) first';
  end if;
end
$$;

alter table public.goal_plans add column if not exists ai_reviewed_version integer;

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.goal_plans'::regclass
                 and conname = 'goal_plans_ai_reviewed_version') then
    alter table public.goal_plans add constraint goal_plans_ai_reviewed_version
      check (ai_reviewed_version is null or ai_reviewed_version >= 1);
  end if;
end
$$;

comment on column public.goal_plans.ai_reviewed_version is
  'G14b 봇(AI) 점검이 완료된 최고 plan_version(goal_plan_checks AFTER INSERT 트리거가 갱신)';

-- 기존 제약·부분 고유 색인 교체 준비
alter table public.goal_plans drop constraint if exists goal_plans_status;
drop index if exists public.goal_plans_one_active_idx;

-- 기존 행 이관(재실행 안전: 레거시 active/draft 행만 변환)
-- M-1: 이관 UPDATE가 구 G10 goal_plans_before_write()를 발화시키면 version이 오르고 change_kind/change_reason이
-- 지워지며 goal_plan_revisions에 가짜 리비전이 쌓인다. 이관 동안 goal_plans의 사용자 트리거만 끄고 끝나면 다시 켠다
-- (같은 트랜잭션 안이라 실패 시 함께 되돌아간다). version·change_kind·change_reason·리비전은 그대로 보존된다.
alter table public.goal_plans disable trigger user;

update public.goal_plans p
   set ai_reviewed_version = greatest(coalesce(p.ai_reviewed_version, 0), c.max_ver)
  from (
    select plan_id, max(plan_version) as max_ver
      from public.goal_plan_checks
     where source_bot_id is not null
     group by plan_id
  ) c
 where p.id = c.plan_id
   and (p.ai_reviewed_version is null or p.ai_reviewed_version < c.max_ver);

update public.goal_plans
   set status = case
     when status = 'active' and ai_reviewed_version is not null and ai_reviewed_version >= version then 'reviewed'
     when status = 'active' then 'pending_review'
     when status = 'draft' then 'inactive'
     else status
   end
 where status in ('active', 'draft');

alter table public.goal_plans enable trigger user;

alter table public.goal_plans alter column status set default 'pending_review';

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.goal_plans'::regclass
                 and conname = 'goal_plans_status') then
    alter table public.goal_plans add constraint goal_plans_status
      check (status in ('inactive', 'pending_review', 'reviewed', 'tracking', 'archived'));
  end if;
end
$$;

create unique index if not exists goal_plans_one_tracking_idx
  on public.goal_plans (owner_id) where status = 'tracking';

create index if not exists goal_plans_owner_status_updated_idx
  on public.goal_plans (owner_id, status, updated_at desc);

-- G10 잠금 안전망 + G14b 4상태 전환 규칙 통합
create or replace function public.goal_plans_before_write()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_next date := (date_trunc('quarter', (now() at time zone 'Asia/Seoul')) + interval '3 months')::date;
  -- L-1: 설정값은 goal_plan_checks AFTER INSERT 트리거 안에서 일어난 UPDATE(트리거 깊이 > 1)일 때만 인정한다.
  -- 세션이 직접 set_config로 켜고 goal_plans를 고쳐도(깊이 1) 상태 전이·ai_reviewed_version 가드를 우회하지 못한다.
  v_ai_review boolean := current_setting('app.goal_plan_ai_review', true) = 'on'
    and pg_trigger_depth() > 1;
  v_status_only boolean;
begin
  if tg_op = 'INSERT' then
    new.version := 1;
    new.created_at := now();
    new.updated_at := now();
    if new.status is null then
      new.status := 'pending_review';
    end if;
    if new.status in ('reviewed', 'tracking') then
      raise exception '[R-GOAL-STATE] new goal plans must start in pending_review or inactive' using errcode = '22023';
    end if;
    if new.change_version is distinct from 1 then
      new.change_kind := null;
      new.change_reason := null;
    end if;
    if new.locked_until is not null and new.locked_until <> v_next then
      raise exception '[R-GOAL-LOCK] locked_until must be the next KST quarter start (%)', v_next using errcode = '22023';
    end if;
    return new;
  end if;

  if new.id is distinct from old.id or new.owner_id is distinct from old.owner_id then
    raise exception '[R-PERM-02] goal_plans id/owner_id cannot change' using errcode = '42501';
  end if;

  -- AI 점검 완료 트리거 내부 갱신: 버전·잠금은 건드리지 않고 ai_reviewed_version과 상태만 반영
  if v_ai_review then
    new.version := old.version;
    new.created_at := old.created_at;
    new.updated_at := now();
    return new;
  end if;

  -- 사용자 직접 ai_reviewed_version 조작 방지
  if new.ai_reviewed_version is distinct from old.ai_reviewed_version then
    new.ai_reviewed_version := old.ai_reviewed_version;
  end if;

  -- 상태 전환 규칙 검증
  if new.status is distinct from old.status then
    if new.status = 'tracking' and old.status <> 'reviewed' then
      raise exception '[R-GOAL-STATE] only reviewed plans can transition to tracking (current: %)', old.status using errcode = '22023';
    end if;
    if old.status = 'inactive' and new.status = 'reviewed' and coalesce(old.ai_reviewed_version, 0) < old.version then
      raise exception '[R-GOAL-STATE] cannot restore inactive plan to reviewed without AI review of current version' using errcode = '22023';
    end if;
    if old.status = 'pending_review' and new.status = 'reviewed' then
      raise exception '[R-GOAL-STATE] pending_review transitions to reviewed automatically via AI check' using errcode = '22023';
    end if;
    if old.status = 'archived' and new.status <> 'archived' then
      raise exception '[R-GOAL-STATE] archived plans cannot be unarchived' using errcode = '22023';
    end if;
  end if;

  v_status_only :=
    new.title is not distinct from old.title and
    new.target_date is not distinct from old.target_date and
    new.target_kind is not distinct from old.target_kind and
    new.target_value is not distinct from old.target_value and
    new.start_amount is not distinct from old.start_amount and
    new.monthly_amount is not distinct from old.monthly_amount and
    new.max_drawdown_pct is not distinct from old.max_drawdown_pct and
    new.strategy_key is not distinct from old.strategy_key and
    new.instruments is not distinct from old.instruments and
    new.cost_profile is not distinct from old.cost_profile and
    new.rules is not distinct from old.rules and
    new.assumptions is not distinct from old.assumptions and
    new.locked_until is not distinct from old.locked_until;

  if v_status_only then
    -- 순수 상태 전환: 버전·잠금·변경 사유를 건드리지 않는다(재점검 불필요)
    new.version := old.version;
    new.created_at := old.created_at;
    new.updated_at := now();
    new.change_kind := old.change_kind;
    new.change_reason := old.change_reason;
    new.change_version := old.change_version;
    return new;
  end if;

  new.version := old.version + 1;
  new.created_at := old.created_at;
  new.updated_at := now();
  if new.change_version is distinct from new.version then
    new.change_kind := null;
    new.change_reason := null;
  end if;
  if old.locked_until is not null and old.locked_until > v_today then
    if new.locked_until is null or new.locked_until < old.locked_until then
      raise exception '[R-GOAL-LOCK] plan is locked until % (KST); the lock cannot be shortened', old.locked_until using errcode = '42501';
    end if;
    if new.change_kind = 'strategy_change' then
      raise exception '[R-GOAL-LOCK] strategy changes are locked until % (KST)', old.locked_until using errcode = '42501';
    end if;
  end if;
  if new.locked_until is distinct from old.locked_until and new.locked_until is not null and new.locked_until <> v_next then
    raise exception '[R-GOAL-LOCK] locked_until must be the next KST quarter start (%)', v_next using errcode = '22023';
  end if;
  return new;
end
$$;

-- 버전이 실제로 오른 내용 저장(또는 INSERT)일 때만 revision 스냅샷·일지 기록
create or replace function public.goal_plans_after_write()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_reason text;
  v_journal uuid := null;
  v_ref text;
begin
  if tg_op = 'UPDATE' and new.version = old.version then
    return null;
  end if;
  v_reason := case when new.change_version = new.version then new.change_reason else null end;
  if new.change_version = new.version and new.change_kind in ('conservative', 'strategy_change') then
    v_ref := 'goal-plan:' || new.id::text || ':v' || new.version::text;
    insert into public.journal_entries (owner_id, entry_date, kind, status, title, body, client_ref, meta)
    values (
      new.owner_id,
      (now() at time zone 'Asia/Seoul')::date,
      'plan',
      'done',
      left(case when new.change_kind = 'strategy_change' then '목표 계획 전략 변경: ' else '목표 계획 위험 줄이기: ' end
           || btrim(new.title), 200),
      v_reason,
      v_ref,
      jsonb_build_object('goal_plan_id', new.id, 'version', new.version, 'change_kind', new.change_kind,
                         'locked_until', new.locked_until)
    )
    on conflict (owner_id, client_ref) do nothing
    returning id into v_journal;
    if v_journal is null then
      select j.id into v_journal from public.journal_entries j
       where j.owner_id = new.owner_id and j.client_ref = v_ref;
    end if;
  end if;
  insert into public.goal_plan_revisions (owner_id, plan_id, version, snapshot, reason, journal_entry_id)
  values (new.owner_id, new.id, new.version, to_jsonb(new) - 'last_result', v_reason, v_journal);
  return null;
end
$$;

-- 봇 점검(source_bot_id is not null)은 inactive/archived 계획에 금지
create or replace function public.goal_plan_checks_before_insert()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_status text;
begin
  if new.source_bot_id is not null then
    select status into v_status
      from public.goal_plans
     where id = new.plan_id and owner_id = new.owner_id;
    if v_status in ('inactive', 'archived') then
      raise exception '[R-GOAL-STATE] cannot record AI check on % goal plan', v_status using errcode = '22023';
    end if;
  end if;
  return new;
end
$$;

-- 봇 점검 완료 시 ai_reviewed_version 갱신 + pending_review → reviewed 자동 전환
create or replace function public.goal_plan_checks_after_insert()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.source_bot_id is not null then
    perform set_config('app.goal_plan_ai_review', 'on', true);
    update public.goal_plans
       set ai_reviewed_version = greatest(coalesce(ai_reviewed_version, 0), new.plan_version),
           status = case when status = 'pending_review' then 'reviewed' else status end,
           updated_at = now()
     where id = new.plan_id
       and owner_id = new.owner_id
       and status not in ('inactive', 'archived');
    perform set_config('app.goal_plan_ai_review', 'off', true);
  end if;
  return null;
end
$$;

-- 추적중 원자 전환 함수: reviewed 카드만 tracking으로 올리고, 기존 tracking 카드는 reviewed로 내림
create or replace function public.activate_goal_plan_tracking(p_plan_id uuid)
returns table (
  id uuid,
  status text,
  version integer,
  ai_reviewed_version integer,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_target_status text;
begin
  if v_uid is null then
    raise exception '[R-PERM-01] authentication required' using errcode = '42501';
  end if;

  -- 소유자의 대상 카드 + 기존 추적중 카드를 정렬 잠금해 부분 고유 색인 경합 방지
  perform 1
    from public.goal_plans gp
   where gp.owner_id = v_uid
     and (gp.id = p_plan_id or gp.status = 'tracking')
   order by gp.id
   for update;

  select gp.status into v_target_status
    from public.goal_plans gp
   where gp.id = p_plan_id and gp.owner_id = v_uid;

  if v_target_status is null then
    raise exception '[R-GOAL-STATE] goal plan not found' using errcode = 'P0002';
  end if;

  if v_target_status not in ('reviewed', 'tracking') then
    raise exception '[R-GOAL-STATE] only reviewed plans can enter tracking (current: %)', v_target_status using errcode = '22023';
  end if;

  -- 기존 추적중 카드를 먼저 AI 점검 완료로 복귀
  update public.goal_plans gp
     set status = 'reviewed'
   where gp.owner_id = v_uid
     and gp.status = 'tracking'
     and gp.id <> p_plan_id;

  if v_target_status = 'reviewed' then
    update public.goal_plans gp
       set status = 'tracking'
     where gp.id = p_plan_id
       and gp.owner_id = v_uid;
  end if;

  return query
  select gp.id, gp.status, gp.version, gp.ai_reviewed_version, gp.updated_at
    from public.goal_plans gp
   where gp.id = p_plan_id and gp.owner_id = v_uid;
end
$$;

do $$
begin
  if not exists (select 1 from pg_trigger where tgrelid = 'public.goal_plan_checks'::regclass
                 and tgname = 'a_goal_plan_checks_before_insert') then
    create trigger a_goal_plan_checks_before_insert before insert on public.goal_plan_checks
      for each row execute function public.goal_plan_checks_before_insert();
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.goal_plan_checks'::regclass
                 and tgname = 'z_goal_plan_checks_after_insert') then
    create trigger z_goal_plan_checks_after_insert after insert on public.goal_plan_checks
      for each row execute function public.goal_plan_checks_after_insert();
  end if;
end
$$;

revoke all on function public.goal_plans_before_write() from public;
revoke all on function public.goal_plans_after_write() from public;
revoke all on function public.goal_plan_checks_before_insert() from public;
revoke all on function public.goal_plan_checks_after_insert() from public;
revoke all on function public.activate_goal_plan_tracking(uuid) from public;

revoke execute on function public.goal_plans_before_write() from anon, authenticated, service_role;
revoke execute on function public.goal_plans_after_write() from anon, authenticated, service_role;
revoke execute on function public.goal_plan_checks_before_insert() from anon, authenticated, service_role;
revoke execute on function public.goal_plan_checks_after_insert() from anon, authenticated, service_role;
revoke execute on function public.activate_goal_plan_tracking(uuid) from anon, service_role;
grant execute on function public.activate_goal_plan_tracking(uuid) to authenticated;
