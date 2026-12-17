-- MO_WA 목표 전략 G6: 봇 점검 기록 표 goal_plan_checks · 초안(미적용)
-- 계획: /workspace/mo_wa/plans/goal-strategy-plan.md §G6, §6 DB 변경 초안
-- 선행: 20261220090000_goal_plans.sql(G5)이 먼저 적용돼 있어야 한다(같은 승인 묶음, 순서대로 적용).
-- 적용: PM만, 사용자 명시 승인 뒤 Supabase MCP apply_migration(project mtavwzoukrhyeipizcsz). 17:30–18:30 KST 금지.
-- 롤백: 20261221090000_goal_plan_checks.rollback.sql.txt
--
-- - 새 표 하나만 만든다. positions·journal_entries 등 기존 표·정책은 바꾸지 않는다.
-- - 쓰기: MCP record_goal_plan_check(새 scope goal_plans:check) → service_role + x-mowa-bot-id 경로만.
--   기존 가드 mowa_bot_row_guard가 소유자·호출 봇(source_bot_id)을 강제하고 삭제를 막는다.
-- - 점검 기록은 추가만 된다(수정·삭제 불가). 봇 키 삭제 때 FK가 source_bot_id를 비우는 것만 허용.
-- - 계획 본문(goal_plans)은 봇이 바꾸지 못한다: 이 표는 (owner_id, plan_id) FK로 참조만 한다.
-- - 화면(authenticated)은 자기 행 select만. anon 없음. service_role도 select·insert만(update·delete 권한 없음).
-- - G5 표: service_role 권한을 select로 줄인다(봇이 DB 수준에서도 계획·이력을 못 바꿈, G5 리뷰 I-7). 화면 경로(authenticated)는 그대로.
-- - client_ref: 봇이 정하는 멱등 키(소유자당 고유). 같은 키 재전송은 도구가 no-op으로 돌려준다.
-- - G5 리뷰 I-1: 트리거 함수 EXECUTE를 anon·authenticated·service_role에서도 명시적으로 뺀다(G5 함수 포함).
-- - 재실행 안전: if not exists / 이름으로 존재 확인.

do $$
begin
  perform set_config('lock_timeout', '3s', true);
  perform set_config('statement_timeout', '60s', true);
end
$$;

create table if not exists public.goal_plan_checks (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  plan_id uuid not null,
  plan_version integer not null,
  as_of date not null,
  kind text not null,
  result jsonb not null,
  note text,
  client_ref text not null,
  source_bot_id uuid references public.bot_clients(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint goal_plan_checks_plan_fk foreign key (owner_id, plan_id)
    references public.goal_plans (owner_id, id) on delete cascade,
  constraint goal_plan_checks_owner_ref unique (owner_id, client_ref),
  constraint goal_plan_checks_plan_version check (plan_version between 1 and 1000000000),
  constraint goal_plan_checks_kind check (kind in ('daily', 'thesis', 'drop_compare')),
  constraint goal_plan_checks_result check (
    jsonb_typeof(result) = 'object' and octet_length(result::text) <= 8192),
  constraint goal_plan_checks_note check (note is null or char_length(note) between 1 and 1000),
  constraint goal_plan_checks_client_ref check (client_ref ~ '^[A-Za-z0-9._:-]{1,80}$')
);

create index if not exists goal_plan_checks_plan_asof_idx
  on public.goal_plan_checks (plan_id, as_of desc, id desc);

comment on table public.goal_plan_checks is
  'G6 목표 전략 계획 점검 기록(봇 일일 점검·논지 점검). 추가만 가능, 계획 본문은 바꾸지 않는다.';

-- 추가만: 수정은 봇 키 삭제 때 FK가 source_bot_id를 비우는 경우만 허용
create or replace function public.goal_plan_checks_append_only()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if old.source_bot_id is not null and new.source_bot_id is null
     and (to_jsonb(new) - 'source_bot_id') = (to_jsonb(old) - 'source_bot_id') then
    return new;
  end if;
  raise exception '[R-PERM-01] goal_plan_checks rows are append-only' using errcode = '42501';
end
$$;
revoke all on function public.goal_plan_checks_append_only() from public;

do $$
begin
  if not exists (select 1 from pg_trigger where tgrelid = 'public.goal_plan_checks'::regclass
                 and tgname = 'a_goal_plan_checks_bot_guard') then
    create trigger a_goal_plan_checks_bot_guard before insert or update or delete on public.goal_plan_checks
      for each row execute function public.mowa_bot_row_guard();
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.goal_plan_checks'::regclass
                 and tgname = 'b_goal_plan_checks_append_only') then
    create trigger b_goal_plan_checks_append_only before update on public.goal_plan_checks
      for each row execute function public.goal_plan_checks_append_only();
  end if;
end
$$;

alter table public.goal_plan_checks enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'goal_plan_checks'
                 and policyname = 'goal_plan_checks_owner_select') then
    create policy goal_plan_checks_owner_select on public.goal_plan_checks
      for select to authenticated using (owner_id = auth.uid());
  end if;
end
$$;

revoke all on public.goal_plan_checks from anon;
revoke all on public.goal_plan_checks from authenticated;
revoke all on public.goal_plan_checks from service_role;
grant select on public.goal_plan_checks to authenticated;
grant select, insert on public.goal_plan_checks to service_role;

-- G5 리뷰 I-7 + G6 "계획 본문은 봇이 못 바꿈": service_role(봇 경로)은 계획·이력을 읽기만
revoke all on public.goal_plans from service_role;
revoke all on public.goal_plan_revisions from service_role;
grant select on public.goal_plans to service_role;
grant select on public.goal_plan_revisions to service_role;

-- G5 리뷰 I-1: 트리거 함수는 트리거로만 실행(직접 호출 권한 제거)
revoke execute on function public.goal_plan_checks_append_only() from anon, authenticated, service_role;
revoke execute on function public.goal_plans_before_write() from anon, authenticated, service_role;
revoke execute on function public.goal_plans_after_write() from anon, authenticated, service_role;
