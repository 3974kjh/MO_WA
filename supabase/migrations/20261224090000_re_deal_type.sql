-- MO_WA re-deal-type · 부동산 관심단지 매매/전세 구분 · 초안(미적용)
-- 요청: 사용자 12/18 [t690u] "매매/전세 구분 추가해줘". 계획: /workspace/mo_wa/plans/re-deal-type/PLAN.md
-- 적용: PM만, 사용자 명시 승인 뒤 Supabase MCP apply_migration. 17:30–18:30 KST 금지,
--       house-signal 평일 아침 동기화(약 08:00~09:00 KST) 시간도 피한다.
-- 롤백: 20261224090000_re_deal_type.rollback.sql.txt (같은 폴더)
--
-- 바꾸는 것
--  (1) re_complexes.deal_type text not null default 'sale' check (deal_type in ('sale','jeonse'))
--      상수 기본값 NOT NULL 열 추가 → PG11+ 에서 카탈로그만 바뀌고 표 재작성 없음. 기존 행은 전부 'sale' 로 읽힌다(UPDATE 없음, 손실 0).
--  (2) unique (owner_id, external_source, external_id)
--      → unique (owner_id, external_source, external_id, deal_type)
--      같은 단지를 매매 후보와 전세 후보로 각각 한 행씩 둘 수 있게. 기존 행은 모두 'sale' 이라 새 키에서도 중복이 생길 수 없다.
--      새 unique 를 먼저 만들고 옛 unique 를 지운다(중간에 유일성 없는 상태 없음).
--      ※ 옛 onConflict(owner_id,external_source,external_id)를 쓰는 현재 upsert_re_complexes 는 이 적용 뒤 42P10 으로 실패한다.
--        → 적용 전에 앱을 "deal_type 칸이 없으면 예전 키, 있으면 새 키" 로 upsert 하는 호환 코드로 먼저 배포해야 한다(PLAN.md §3).
--  (3) re_sync_runs.category 허용값에 'complexes_jeonse' 추가(전세 목록의 '없어진 매물' 완료일을 매매와 따로 기록).
--      기존 'complexes' 는 매매 뜻 그대로. 기존 행 변경 없음.
--  바꾸지 않는 것: re_complexes_region_idx, re_complex_snapshots(complex_id 로 행에 매달림 → 거래유형별로 자동 분리),
--      RLS·정책·grant·a_re_complexes_bot_guard·updated_at 트리거, app_settings(전세 기준은 새 키 re_jeonse_criteria 로 앱에서만).
--  재실행 안전: 모두 존재 확인 뒤 실행.
--  잠금: ADD COLUMN/ADD CONSTRAINT/DROP CONSTRAINT 는 ACCESS EXCLUSIVE 를 짧게 잡는다(97행 수준, unique 인덱스 재생성도 즉시).
--      lock_timeout 3s 로 긴 트랜잭션 뒤에서 웹 읽기를 막지 않게 한다. 실패하면 전체 롤백 → 몇 분 뒤 그대로 재실행.

do $$
begin
  perform set_config('lock_timeout', '3s', true);
  perform set_config('statement_timeout', '60s', true);
end
$$;

-- (1) 거래유형 칸
alter table public.re_complexes add column if not exists deal_type text not null default 'sale';

do $$
begin
  perform set_config('lock_timeout', '3s', true);
  if not exists (select 1 from pg_constraint
                 where conrelid = 'public.re_complexes'::regclass and conname = 're_complexes_deal_type_check') then
    alter table public.re_complexes add constraint re_complexes_deal_type_check
      check (deal_type in ('sale', 'jeonse'));
  end if;
end
$$;

-- (2) 유일 키 확장: 새 키 추가 → 옛 키 제거
do $$
begin
  perform set_config('lock_timeout', '3s', true);
  if not exists (select 1 from pg_constraint
                 where conrelid = 'public.re_complexes'::regclass
                   and conname = 're_complexes_owner_source_external_deal_key') then
    alter table public.re_complexes add constraint re_complexes_owner_source_external_deal_key
      unique (owner_id, external_source, external_id, deal_type);
  end if;
end
$$;

alter table public.re_complexes
  drop constraint if exists re_complexes_owner_id_external_source_external_id_key;

-- (3) 전세 동기화 완료 카테고리
do $$
declare
  v_def text;
begin
  perform set_config('lock_timeout', '3s', true);
  select pg_get_constraintdef(oid) into v_def from pg_constraint
   where conrelid = 'public.re_sync_runs'::regclass and conname = 're_sync_runs_category_check';
  if v_def is null or position('complexes_jeonse' in v_def) = 0 then
    alter table public.re_sync_runs drop constraint if exists re_sync_runs_category_check;
    alter table public.re_sync_runs add constraint re_sync_runs_category_check
      check (category in ('complexes', 'subscriptions', 'complexes_jeonse'));
  end if;
end
$$;

comment on column public.re_complexes.deal_type is
  're-deal-type: 거래유형. sale = 매매(기존 행 전부), jeonse = 전세. 유일 키 (owner_id, external_source, external_id, deal_type) 의 일부 — 같은 단지가 매매·전세 후보로 각각 한 행. 가격 칸(snapshot med_price·ask_min/max)은 그 행의 거래유형 기준 금액(만원).';
comment on constraint re_complexes_owner_source_external_deal_key on public.re_complexes is
  're-deal-type: 옛 unique (owner_id, external_source, external_id) 를 대체. upsert onConflict 도 이 4열을 써야 한다.';
comment on constraint re_sync_runs_category_check on public.re_sync_runs is
  're-deal-type: complexes = 관심단지 매매, complexes_jeonse = 관심단지 전세, subscriptions = 청약.';

notify pgrst, 'reload schema';
