-- MO_WA 목표 전략 G10: 분기 변경 잠금(D7(c)) · 변경 사유 → 일지 자동 기록 · 웹 논지 점검 기록 · 초안(미적용)
-- 계획: /workspace/mo_wa/plans/goal-strategy-plan.md §G10, D7
-- 선행: 20261220090000_goal_plans.sql(G5) → 20261221090000_goal_plan_checks.sql(G6) 다음에 적용(같은 승인 묶음, 순서대로).
-- 적용: PM만, 사용자 명시 승인 뒤 Supabase MCP apply_migration(project mtavwzoukrhyeipizcsz). 17:30–18:30 KST 금지.
-- 롤백: 20261222090000_goal_plan_lock.rollback.sql.txt
--
-- - goal_plans에 '이번 저장의 변경' 칸 3개를 더한다: change_kind · change_reason · change_version.
--   change_version = 이 저장이 만드는 버전일 때만 유효(아니면 트리거가 비운다 → 지난 사유가 다음 저장에 묻어가지 않음).
-- - 저장 트리거(after)가 위험 줄이기·전략 변경 저장이면 journal_entries에 kind 'plan' 1행을 같은 트랜잭션에서 넣고
--   goal_plan_revisions.reason·journal_entry_id에 잇는다. 일지 client_ref = 'goal-plan:<계획 id>:v<버전>'(기존 unique(owner_id, client_ref))
--   → 같은 버전에 일지는 1행뿐(재시도·충돌로 늘지 않음). 409(버전 충돌)는 0행 update라 트리거가 돌지 않는다.
--   journal_entries 표·제약·정책은 바꾸지 않는다(kind 'plan'은 원래 허용). 기존 행은 건드리지 않는다.
-- - 잠금 안전망(before): 잠긴 동안(locked_until > 오늘 KST) locked_until을 줄이거나 지울 수 없고, change_kind 'strategy_change' 저장을 거부.
--   새 locked_until은 '다음 KST 분기 시작일'만 허용. 무엇이 위험 줄이기인지는 앱 서버가 판정(src/lib/goal/lock.ts).
-- - 논지 점검: 화면(authenticated)이 자기 계획에 kind 'thesis' 점검만 넣을 수 있게 한다(source_bot_id 칸 권한 없음 → 항상 null).
--   봇 경로(service_role)·추가만(append-only)·수정/삭제 불가는 G6 그대로.
-- - 재실행 안전: if not exists / 이름으로 존재 확인 / create or replace.

do $$
begin
  perform set_config('lock_timeout', '3s', true);
  perform set_config('statement_timeout', '60s', true);
  -- 선행 확인: 순서가 틀리면 아무것도 바꾸기 전에 멈춘다
  if to_regclass('public.goal_plans') is null or to_regclass('public.goal_plan_checks') is null then
    raise exception 'G10 requires G5 (goal_plans) and G6 (goal_plan_checks) first';
  end if;
end
$$;

alter table public.goal_plans add column if not exists change_kind text;
alter table public.goal_plans add column if not exists change_reason text;
alter table public.goal_plans add column if not exists change_version integer;

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.goal_plans'::regclass
                 and conname = 'goal_plans_change_kind') then
    alter table public.goal_plans add constraint goal_plans_change_kind check (
      change_kind is null or change_kind in ('initial','metadata_only','conservative','strategy_change'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.goal_plans'::regclass
                 and conname = 'goal_plans_change_reason') then
    alter table public.goal_plans add constraint goal_plans_change_reason check (
      change_reason is null or char_length(btrim(change_reason)) between 1 and 500);
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.goal_plans'::regclass
                 and conname = 'goal_plans_change_reason_needed') then
    alter table public.goal_plans add constraint goal_plans_change_reason_needed check (
      change_kind is null or change_kind not in ('conservative','strategy_change') or change_reason is not null);
  end if;
end
$$;

comment on column public.goal_plans.change_kind is 'G10 이번 저장의 변경 종류(앱 판정). change_version이 이 행 version과 같을 때만 유효';
comment on column public.goal_plans.change_reason is 'G10 이번 저장의 변경 사유(위험 줄이기·전략 변경은 필수, ≤500자). 일지·이력에 복사';
comment on column public.goal_plans.change_version is 'G10 앱이 이 변경으로 만들려는 version(=읽은 버전+1, 새 계획은 1)';

-- 버전·소유자 고정 + G10 잠금 안전망
create or replace function public.goal_plans_before_write()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_next date := (date_trunc('quarter', (now() at time zone 'Asia/Seoul')) + interval '3 months')::date;
begin
  if tg_op = 'INSERT' then
    new.version := 1;
    new.created_at := now();
    new.updated_at := now();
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
  new.version := old.version + 1;
  new.created_at := old.created_at;
  new.updated_at := now();
  -- 이번 저장용이 아닌 변경 칸(예전 값이 그대로 남은 것)은 비운다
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

-- 저장마다 스냅샷 1행 + (위험 줄이기·전략 변경이면) 일지 1행을 같은 트랜잭션에서 남기고 잇는다.
-- security definer: 사용자에게 revisions insert 권한을 주지 않고도 기록(직접 위조 불가). 일지 행의 owner는 이 계획 행의 owner(RLS로 본인 확인됨).
create or replace function public.goal_plans_after_write()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_journal uuid;
  v_reason text;
  v_ref text;
begin
  if new.change_kind in ('conservative','strategy_change') and new.change_reason is not null
     and new.change_version = new.version then
    v_reason := new.change_reason;
    v_ref := 'goal-plan:' || new.id::text || ':v' || new.version::text;
    insert into public.journal_entries (owner_id, entry_date, kind, state, title, memo_md, client_ref, source_ref)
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
revoke all on function public.goal_plans_before_write() from public;
revoke all on function public.goal_plans_after_write() from public;
revoke execute on function public.goal_plans_before_write() from anon, authenticated, service_role;
revoke execute on function public.goal_plans_after_write() from anon, authenticated, service_role;

-- 화면의 논지 점검(kind 'thesis')만: 자기 계획(복합 FK), source_bot_id는 칸 권한이 없어 항상 null
grant insert (owner_id, plan_id, plan_version, as_of, kind, result, note, client_ref)
  on public.goal_plan_checks to authenticated;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'goal_plan_checks'
                 and policyname = 'goal_plan_checks_owner_insert_thesis') then
    create policy goal_plan_checks_owner_insert_thesis on public.goal_plan_checks
      for insert to authenticated
      with check (owner_id = auth.uid() and kind = 'thesis' and source_bot_id is null);
  end if;
end
$$;
