# 렌더 캐시 일회성 백필 (R-FMT-14 P1, `fe16-r1`)

PM이 P1을 착지한 **뒤에** 한 번 실행한다. 보관되지 않은 모든 리포트를 실제 렌더러
(`buildWriteTimeCachedRender`, upsert_report와 같은 함수)로 다시 렌더해 현재 `RENDERER_VERSION` 키로 캐시를 채운다.
24KB를 넘는 리포트는 읽기 경로가 다시 렌더하지 않으므로(L-1) 이 백필이나 다음 upsert_report로만 새 그림이 된다.

## 하는 일 / 하지 않는 일

- 쓰는 열: `reports.body_blocks`, `reports.toc`만. 쓰기는 `public.mowa_set_report_render_cache` RPC로만 한다.
- 읽기만 하는 열: `body_md`, `version`. 본문·제목·version은 바꾸지 않고, 이력(report_revisions)도 생기지 않는다.
  `updated_at`은 기존 트리거 때문에 쓰기한 행에서 바뀐다.
- 건너뛰는 행: 보관된 행, 키가 현재 버전이고 내용 해시가 새 렌더와 같은 행(그래서 다시 돌려도 쓰기 0).
- 렌더할 수 없는 행(200KB 초과, 렌더 오류): 기존 캐시를 건드리지 않고 `failures`에 넣는다. 종료 코드는 1.

## 실행

자격 증명은 환경 변수 `DATABASE_URL`(Postgres 직접 연결, 예: Supabase의 연결 문자열, TLS면 `?sslmode=require`)로만 받는다.
스크립트는 파일에서 키를 읽지 않고, 연결 문자열·소유자 id·본문을 출력하지 않는다. 출력에는 리포트 id, 바이트, 건수만 나온다.

```sh
# 1) dry-run(기본). 세션이 읽기 전용이라 쓰기가 일어날 수 없다
DATABASE_URL=… node scripts/backfill-render-cache/run.mjs --summary ./backfill-dry.json

# 2) 실제 쓰기. 배치마다 쓰기 전에 직전 캐시 값을 스냅샷(JSONL, 권한 600)에 덧붙이고 fsync한다
DATABASE_URL=… node scripts/backfill-render-cache/run.mjs --write --snapshot ./backfill-snapshots/fe16.jsonl

# 3) 되돌리기. 백필 뒤 바뀐 리포트(version이나 키가 다름)는 건너뛴다
DATABASE_URL=… node scripts/backfill-render-cache/run.mjs --rollback ./backfill-snapshots/fe16.jsonl
```

옵션: `--batch N`(기본 50, 최대 500), `--limit N`(앞에서 N건만), `--verbose`(대상 행마다 id와 바이트를 한 줄씩), `--summary 파일`.
`--snapshot`을 생략하면 `./backfill-snapshots/render-cache-<시각>.jsonl`에 만든다. 이미 있는 파일은 덮어쓰지 않는다.
스냅샷에는 직전 캐시 HTML이 들어 있다. 작업이 끝나면 안전한 곳에 보관하거나 지운다.

## 요약 출력(JSON)

| 필드                                           | 뜻                                                                        |
| ---------------------------------------------- | ------------------------------------------------------------------------- |
| `scanned` / `upToDate` / `targets` / `written` | 읽은 행 / 이미 최신 / 다시 쓸 행 / 실제로 쓴 행 (dry-run이면 0)           |
| `overRerenderLimit`                            | `body_md` 24KB 초과인 대상(읽기 경로가 다시 렌더하지 않는 리포트) 수와 id |
| `failures`                                     | `{id, reason}`: `render-fallback`, `no-body`, `write-failed:<코드>`       |
| `bytes`                                        | 대상의 body_md 합계·최대, 새 캐시 합계·최대(바이트)                       |
| `byPrevRenderer`                               | 대상의 이전 렌더러 버전별 건수(`fe15-r4`, `none` 등)                      |

## 테스트

- `core.spec.ts`: 모의 저장소로 dry-run, write, 재실행 쓰기 0, rollback 복원, 바뀐 행 건너뛰기, 쓰기 실패 집계를 확인한다.
- `pg.spec.ts`: `BACKFILL_TEST_DATABASE_URL`이 있을 때만 돈다. 루프백, `mowa_local_*` DB, 예약 포트가 아닌 일회용 클러스터에만 붙는다.
  마이그레이션(`scripts/local-stack-up.mjs`)을 적용한 DB에서 `run.mjs`를 자식 프로세스로 돌려 위 네 단계를 확인한다.

```sh
initdb -D /tmp/bf -U postgres --auth=trust && pg_ctl -D /tmp/bf -o "-p 55451 -c listen_addresses=127.0.0.1" start
psql -h 127.0.0.1 -p 55451 -U postgres -c 'create database mowa_local_backfill'
MOWA_DB_PORT=55451 MOWA_DB_NAME=mowa_local_backfill node scripts/local-stack-up.mjs
BACKFILL_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55451/mowa_local_backfill pnpm exec vitest run scripts/backfill-render-cache
```
