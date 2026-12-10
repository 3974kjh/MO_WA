# supabase/tests — 실제 PostgreSQL 테스트 (로컬 전용)

vitest 게이트(`pnpm vitest run`)는 DB 없이 돈다. 이 폴더의 `.psql` 테스트는 실제 PG에서 트리거·백필·권한을 확인한다.

## 왜 CI에 없나 (B13 리뷰 Nit-6)

- 이 저장소에는 CI 워크플로(`.github/workflows`)가 없다. 게이트는 lint·check·vitest·build·perf·e2e를 사람이/에이전트가 돌리는 것.
- vitest 안에서 PG를 띄우려면 새 의존성(pglite·embedded-postgres)이 필요하고, 확장·역할(anon·authenticated·service_role)·`auth` 스키마를 모사해야 한다. 지금은 추가하지 않았다.
- 그래서 DB를 바꾸는 묶음(마이그레이션·백필·권한 SQL)은 **적용 전에 아래를 로컬에서 돌리고 로그를 리뷰에 붙인다**.

## 실행

```sh
# 로컬 PG(127.0.0.1)에 mowa_local_* DB를 만들고 마이그레이션 전부 적용
MOWA_DB_PORT=54330 MOWA_DB_NAME=mowa_local_b12 node scripts/local-stack-up.mjs
PGPORT=54330 PGDATABASE=mowa_local_b12 pnpm db:test:estimated:local                 # 트리거 + 백필·미리보기
PGPORT=54330 PGDATABASE=mowa_local_b12 bash supabase/tests/run-market-estimated-local.sh --after-revoke   # guard-revoke 적용 뒤: service_role execute=false 단언
```

러너는 호스트 127.0.0.1·DB 이름 `mowa_local*`만 받는다. 모든 테스트는 한 트랜잭션에서 돌고 ROLLBACK한다.

| 파일                                                  | 보는 것                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `market_indicators_estimated.psql`                    | estimated 가드 트리거 (a)~(h), 함수 권한(anon/authenticated/public 없음, SECURITY DEFINER 아님), service_role(회수 뒤)                                                                                                                                                                                                                                                 |
| `market_indicators_estimated_backfill.psql`           | 백필·미리보기 실행: 확실한 날만 true, 깨진 메모(잘림·접두사 없음·공백 변형·feed_id 없음)·불가능한 feed_date, 미리보기 예상 = 백필 UPDATE 수, [4] 깨진 메모만 있는 날, B15: feed_date 없음·숫자(Q3), 깨진 메모 누출(Q4), 블록마다 같은 정의(Q5), [4] 불가능한 날짜(P3)·그날 메모 덮음(R1)·소유자 범위(R3)·깨진 호출만(R4)·usdkrw 없는 호출(R5b)·audit_ids 중복 없음(R6) |
| `approve_proposal_g3*.psql`, `household_finance.psql` | 이전 묶음(G3·t502)                                                                                                                                                                                                                                                                                                                                                     |
