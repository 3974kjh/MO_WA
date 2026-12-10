-- B12 환율 '추정' 표시를 칸으로(PLAN B5 리뷰 M-1 이월). market_indicators(지표 일별 값 표)에 칸 1개를 더한다. 새 표 없음.
-- Do NOT apply remotely from the agent — PM only, 사용자 승인 뒤 Supabase MCP apply_migration. 17:30–18:30 KST는 피한다.
--
-- - 더하기만 한다: boolean, null 허용, 기본값 없음. 기존 행은 하나도 바뀌지 않는다(null = '기록 없음'; 앱은 이때 예전처럼
--   감사 요약 R-FEED-36(메모)을 본다). 기본값이 없어 표를 다시 쓰지 않는다(메타데이터만 바뀜, 잠금은 순간).
-- - 뜻: true = 그날 값이 피드에서 quality='estimated'(추정·전날 값 반복)로 들어옴 / false = 추정 표시 없이 들어온 값(확정으로 본다)
--   / null = 모름(이 마이그레이션 이전 행, 또는 칸을 쓰지 못한 행). usdkrw 말고도 쓸 수 있지만 지금 피드는 usdkrw만 채운다.
-- - 기존 값을 바꾸는 문장(UPDATE)은 이 파일에 없다. 채우기는 backfill.sql(별도, PM이 미리보기를 보고 실행).
-- - RLS: market_indicators의 기존 행 정책(owner_id = auth.uid())과 표 단위 권한이 새 칸에도 그대로 적용된다(칸 단위 grant·정책 없음).
--   봇 쓰기 가드 트리거(a_market_indicators_bot_guard)와 apply_market_feed RPC는 건드리지 않는다.
-- - 제약·인덱스 없음: boolean이라 값 검사가 필요 없고, 앱은 (owner_id, key, as_of) 유일 키로 찾는다.
-- - (리뷰 L-1) 낡은 표시 방지 트리거 b_market_indicators_estimated_guard: 행의 value가 바뀌는 UPDATE가 같은 문장에서
--   estimated를 함께 쓰지 않으면(= 값만 바뀌고 표시는 옛것) estimated를 null(모름 → 앱은 메모를 본다)로 만든다.
--   피드의 값 쓰기(apply_market_feed의 upsert)는 estimated를 쓰지 않으므로, 뒤따르는 표시 UPDATE가 실패하거나 지연되거나
--   코드가 되돌려진 동안 값이 바뀌어도 옛 false/true가 새 값 위에 남지 않는다. value가 안 바뀌는 UPDATE(표시 쓰기·백필)는 그대로.
--   함수는 RLS·권한·RPC를 건드리지 않고, 트리거는 이 파일이 만든 것 하나뿐(재실행: drop if exists + create).
-- 롤백: 20261210130000_market_indicators_estimated.rollback.sql.txt (칸만 지운다. 앱은 메모로 되돌아가 안전하다)

alter table public.market_indicators
  add column if not exists estimated boolean;

comment on column public.market_indicators.estimated is
  'true=피드가 quality=estimated(추정·전날 값 반복)로 보낸 값, false=표시 없이 들어온 값(확정), null=모름(옛 행; 앱은 감사 요약 R-FEED-36을 본다). B12';

create or replace function public.market_indicators_estimated_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.value is distinct from old.value and new.estimated is not distinct from old.estimated then
    new.estimated := null;
  end if;
  return new;
end
$$;

revoke execute on function public.market_indicators_estimated_guard() from public, anon, authenticated;

drop trigger if exists b_market_indicators_estimated_guard on public.market_indicators;
create trigger b_market_indicators_estimated_guard
  before update on public.market_indicators
  for each row execute function public.market_indicators_estimated_guard();
