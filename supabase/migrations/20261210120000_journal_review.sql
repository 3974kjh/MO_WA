-- B7 매매 복기와 원칙 체크(PLAN §B7, 항목 9). 기존 매매 일지 행에 칸 3개를 더한다(새 표 없음).
-- Do NOT apply remotely from the agent — PM only, 사용자 승인 뒤 Supabase MCP apply_migration. 17:30–18:30 KST는 피한다.
--
-- - 더하기만 한다: 세 칸 모두 null 허용 또는 기본값. 기존 행은 principle_checks='{}'만 채워지고 다른 값은 바뀌지 않는다.
--   positions(보유)·다른 표는 건드리지 않는다.
-- - RLS: journal_entries의 기존 행 정책(owner_id = auth.uid())과 표 단위 권한이 새 칸에도 그대로 적용된다(칸 단위 grant 없음).
-- - principle_checks: {조항 ID: 'kept'|'broken'|'na'}. 키(PRINCIPLE_CLAUSES)와 값은 서버(zod·핸들러)가 검사하고,
--   DB check는 jsonb 형태(object)만 본다(조항이 바뀌어도 마이그레이션이 필요 없게).
-- - reviewed_at: 사용자가 화면에서 복기를 확정한 시각(서버가 찍는다). 봇이 쓴 복기는 null = 초안.
-- - 검색 tsv(20261125101000)는 그대로 둔다: review_md는 검색 대상이 아니다.
-- 롤백: 트리거·함수·칸(제약은 칸과 함께 지워진다) — 20261210120000_journal_review.rollback.sql.txt

-- (1) 칸. 제약은 칸과 따로 이름을 붙여 더한다 — 칸만 먼저 있던 상태에서 다시 실행해도 제약이 빠지지 않게(재실행 안전).
alter table public.journal_entries
  add column if not exists review_md text,
  add column if not exists reviewed_at timestamptz,
  add column if not exists principle_checks jsonb not null default '{}'::jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.journal_entries'::regclass and conname = 'journal_entries_review_md_len') then
    alter table public.journal_entries add constraint journal_entries_review_md_len
      check (review_md is null or char_length(review_md) <= 4000);
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.journal_entries'::regclass and conname = 'journal_entries_principle_checks_object') then
    alter table public.journal_entries add constraint journal_entries_principle_checks_object
      check (jsonb_typeof(principle_checks) = 'object');
  end if;
end
$$;

-- (2) Q7을 DB에서도 지킨다(심층 방어, 리뷰 M-1). 봇은 service_role이라 RLS를 거치지 않고, 앱 코드의 '확정됐는지 확인 뒤 쓰기'는
--     확인과 쓰기 사이에 사용자가 확정하면 뚫린다. 그래서 service_role 쓰기에 대해 다음을 DB가 거부한다(사용자 세션은 영향 없음):
--       - 봇이 reviewed_at을 정하거나 바꿈(복기 확정은 사용자만)
--       - 이미 확정된(reviewed_at 있음) 행의 review_md·principle_checks 변경
--       - 이미 확정된 행을 보관(archived_at 변경) — 보관하면 원칙 통계에서 빠진다
--       - principle_checks에 'broken'(어김)을 새로 쓰기
--     errcode 42501, 메시지 앞에 [R-PERM-19](MCP가 R-PERM-19로 알아본다). 기존 a_journal_entries_bot_guard(R-PERM-01/03) 다음에 돈다.
create or replace function public.journal_review_bot_guard()
returns trigger
language plpgsql
set search_path = public, extensions, pg_temp
as $$
begin
  if not public.mowa_is_service() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.reviewed_at is not null then
      raise exception '[R-PERM-19] bots cannot confirm a review' using errcode = '42501';
    end if;
  else
    if new.reviewed_at is distinct from old.reviewed_at then
      raise exception '[R-PERM-19] bots cannot set reviewed_at' using errcode = '42501';
    end if;
    if old.reviewed_at is not null then
      if new.review_md is distinct from old.review_md
         or new.principle_checks is distinct from old.principle_checks then
        raise exception '[R-PERM-19] review already confirmed by the user' using errcode = '42501';
      end if;
      if new.archived_at is distinct from old.archived_at then
        raise exception '[R-PERM-19] bots cannot archive an entry with a confirmed review' using errcode = '42501';
      end if;
    end if;
  end if;
  if jsonb_path_exists(new.principle_checks, '$.* ? (@ == "broken")')
     and (tg_op = 'INSERT' or new.principle_checks is distinct from old.principle_checks) then
    raise exception '[R-PERM-19] bots may not mark a principle as broken' using errcode = '42501';
  end if;
  return new;
end
$$;

revoke execute on function public.journal_review_bot_guard() from public, anon, authenticated;

drop trigger if exists b_journal_review_bot_guard on public.journal_entries;
create trigger b_journal_review_bot_guard
  before insert or update on public.journal_entries
  for each row execute function public.journal_review_bot_guard();

comment on column public.journal_entries.review_md is 'B7 복기(결과·배운 점, ≤4000자). 봇은 초안만';
comment on column public.journal_entries.reviewed_at is 'B7 사용자가 복기를 확정한 시각(서버 기록). null이면 초안 또는 복기 없음';
comment on column public.journal_entries.principle_checks is 'B7 원칙 체크 {PRINCIPLE_CLAUSES id: kept|broken|na}. broken은 사용자만';
