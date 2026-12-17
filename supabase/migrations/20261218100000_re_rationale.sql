-- MO_WA 관심단지 점수 근거 + 매수 기준(re_criteria) · 초안(미적용)
-- 요청: 사용자 → house-signal-boot 전달(12/18 00:08). 계획: /workspace/mo_wa/plans/re-rationale/PLAN.md
-- 적용: PM만, 사용자 명시 승인 뒤 Supabase MCP apply_migration(project mtavwzoukrhyeipizcsz). 17:30–18:30 KST 금지.
--       house-signal 평일 아침 동기화(약 08:00~09:00 KST) 시간도 피한다(upsert_re_complexes와 잠금 경합).
-- 롤백: 20261218100000_re_rationale.rollback.sql (같은 폴더)
--
-- 더하기만 한다.
--  - re_complexes.rationale jsonb: null 허용·기본값 없음 → PG17에서 카탈로그만 바뀌고 표 재작성 없음. 기존 97행은 null 그대로.
--  - DB 한도는 서버 한도보다 넉넉히 둔다: jsonb::text 는 ': '·', ' 공백이 붙어 JSON.stringify 보다 길다(한글은 3바이트).
--  - 제약 2개는 NOT VALID로 붙인 뒤 VALIDATE(검사 대상: re_complexes 97행 전부 null, app_settings 2행은 다른 키라 통과).
--  - re_complexes.scores(기존 jsonb, 34행 채워짐)·re_complex_snapshots.score(기존 numeric, 34행 채워짐) 는 DDL 변경 없음.
--    스냅샷 score 채우기는 앱(MCP 핸들러)이 앞으로 들어오는 행에만 한다. 기존 행 백필 없음.
--  - app_settings 는 표·정책 그대로. 키 're_criteria' 의 값 모양만 제약으로 막는다(object, 16KB 이하 안전망).
--  - RLS·정책·grant·트리거·함수 변경 없음: 새 칸은 기존 표 단위 정책(owner_id = auth.uid())과 grant를 그대로 따른다.
--    봇 쓰기는 기존 a_re_complexes_bot_guard(mowa_bot_row_guard)를 그대로 거친다.
--  - positions 등 보유 데이터와 다른 표는 건드리지 않는다.
--
-- 잠금: ADD COLUMN / ADD CONSTRAINT ... NOT VALID 는 ACCESS EXCLUSIVE를 아주 짧게(카탈로그만) 잡는다.
--       VALIDATE CONSTRAINT 는 SHARE UPDATE EXCLUSIVE(읽기·쓰기 안 막음)로 97행·2행을 훑는다.
--       lock_timeout 3s: 긴 트랜잭션 뒤에 줄 서서 웹 읽기를 막는 일을 방지. 실패하면 전체가 롤백되니 몇 분 뒤 그대로 다시 실행.
--       (set_config(...,true)는 트랜잭션 범위 — apply_migration 실행기가 감싸는 트랜잭션 안에서만 효과가 있다.)

do $$
begin
  perform set_config('lock_timeout', '3s', true);
  perform set_config('statement_timeout', '60s', true);
end
$$;

-- (1) 점수 근거 칸
alter table public.re_complexes add column if not exists rationale jsonb;

-- (2) 모양 제약(재실행 안전: 이름으로 존재 확인)
do $$
begin
  perform set_config('lock_timeout', '3s', true);
  if not exists (select 1 from pg_constraint
                 where conrelid = 'public.re_complexes'::regclass and conname = 're_complexes_rationale_shape') then
    alter table public.re_complexes add constraint re_complexes_rationale_shape
      check (rationale is null
             or (jsonb_typeof(rationale) = 'object' and octet_length(rationale::text) <= 32768))
      not valid;
  end if;
  if not exists (select 1 from pg_constraint
                 where conrelid = 'public.app_settings'::regclass and conname = 'app_settings_re_criteria_shape') then
    alter table public.app_settings add constraint app_settings_re_criteria_shape
      check (key <> 're_criteria'
             or (jsonb_typeof(value) = 'object' and octet_length(value::text) <= 16384))
      not valid;
  end if;
end
$$;

alter table public.re_complexes validate constraint re_complexes_rationale_shape;
alter table public.app_settings validate constraint app_settings_re_criteria_shape;

comment on column public.re_complexes.rationale is
  're-rationale: 단지별 점수 근거 JSON(≤20KB). 봇(house-signal, realestate:write)만 upsert_re_complexes로 쓴다. 모양 = PLAN.md §4 (v=1: as_of, items[9], flow, report). null = 근거 없음.';
comment on constraint re_complexes_rationale_shape on public.re_complexes is
  're-rationale: rationale는 object이고 jsonb 텍스트 32768바이트 이하(DB 안전망). 실제 한도 20000바이트(UTF-8, JSON.stringify 기준)와 키·값 검사는 서버(zod)가 한다.';
comment on constraint app_settings_re_criteria_shape on public.app_settings is
  're-rationale: 키 re_criteria(매수 기준) 값은 object이고 jsonb 텍스트 16384바이트 이하(DB 안전망, 서버 한도 8000바이트). 범위 검사는 서버(zod, criteria.py와 같은 범위).';

-- PostgREST 스키마 캐시 새로고침(새 칸을 바로 select/upsert 할 수 있게)
notify pgrst, 'reload schema';
