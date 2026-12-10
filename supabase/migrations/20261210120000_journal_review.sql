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
-- 롤백: 20261210120000_journal_review.rollback.sql.txt

alter table public.journal_entries
  add column if not exists review_md text
    constraint journal_entries_review_md_len check (review_md is null or char_length(review_md) <= 4000),
  add column if not exists reviewed_at timestamptz,
  add column if not exists principle_checks jsonb not null default '{}'::jsonb
    constraint journal_entries_principle_checks_object check (jsonb_typeof(principle_checks) = 'object');

comment on column public.journal_entries.review_md is 'B7 복기(결과·배운 점, ≤4000자). 봇은 초안만';
comment on column public.journal_entries.reviewed_at is 'B7 사용자가 복기를 확정한 시각(서버 기록). null이면 초안 또는 복기 없음';
comment on column public.journal_entries.principle_checks is 'B7 원칙 체크 {PRINCIPLE_CLAUSES id: kept|broken|na}. broken은 사용자만';
