# 렌더 캐시 일회성 백필 (R-FMT-14 P1, `fe16-r1`)

PM이 P1을 착지한 **뒤에** 한 번 실행한다. 보관되지 않은 모든 리포트를 실제 렌더러
(`buildWriteTimeCachedRender`, upsert_report와 같은 함수)로 다시 렌더해 현재 `RENDERER_VERSION` 키로 캐시를 채운다.
상세 화면(읽기 경로)은 렌더하지 않는다(I-6, `READ_RERENDER = false`). 그래서 지금 있는 리포트는 이 백필이나
다음 upsert_report로만 새 그림이 된다. 그 전까지 화면은 직전 캐시(`fe15-r4`)를 그대로 보이고, 캐시가 아예 없으면 본문을 글자 그대로 보인다.

## 언제 돌리나

- **17:30–18:30 KST는 피한다.** 그 시간에 브리핑 upsert가 몰린다.
- 동시 쓰기와 겹쳐도 안전하다(아래 조건부 쓰기). 다만 겹친 행은 건너뛰므로 다시 돌려야 할 수 있다.

## 연결

- `public.mowa_set_report_render_cache`의 EXECUTE는 `service_role`에게만 있다. PostgREST(supabase-js)로는 부르지 않는다.
  Postgres **직접 연결**(`postgres` 역할)이 필요하다. 5432 직접 연결이나 Supabase **session 풀러**를 쓴다.
- **transaction 풀러(6543)는 쓰지 않는다.**
  - dry-run의 `set session characteristics … read only`가 다음 트랜잭션에 남지 않는다. 그러면 심층 방어가 사라진다.
  - 행 잠금 트랜잭션도 연결 하나에서 돌아야 한다.
- 자격 증명은 환경 변수 `DATABASE_URL`로만 받는다. TLS면 `?sslmode=require`를 붙인다.
  - 스크립트는 파일에서 키를 읽지 않는다.
  - 연결 문자열·소유자 id·본문을 출력하지 않는다. 출력에는 리포트 id, 바이트, 건수만 나온다.

## 하는 일 / 하지 않는 일

- 쓰는 열: `reports.body_blocks`, `reports.toc`만. 쓰기는 RPC로만 한다.
- 읽기만 하는 열: `body_md`, `version`.
  - 본문·제목·version은 바꾸지 않고, 이력(report_revisions)도 생기지 않는다.
  - **`updated_at`도 바꾸지 않는다.** 아래 "updated_at" 절.
- **조건부 쓰기(행마다 트랜잭션).** 순서는 이렇다.
  1. `select … for update`로 행을 잠근다.
  2. version과 `body_blocks`가 읽었을 때와 같을 때만 RPC를 부른다.
  3. 그 사이 upsert_report가 바꿨으면 쓰지 않고 `skippedChanged`에 넣는다. 그 행은 upsert가 쓴 새 캐시가 맞다.
  4. 이미 쓰려는 값과 같으면 쓰지 않는다(`same`). 두 번째 rollback도 쓰기 0이다.

## updated_at

화면은 같은 날짜 리포트 중 `updated_at`이 가장 늦은 것을 '최신'으로 고른다(`read.ts`: `report_date desc, updated_at desc`).
그래서 백필·rollback은 `updated_at`을 바꾸면 안 된다.

- 트리거 `reports_updated_at`(`set_updated_at`)은 모든 UPDATE에서 `updated_at := now()`로 덮어쓴다. 끄는 설정이 없어서,
  RPC 뒤에 `update … set updated_at = 원래 값`을 해도 트리거가 다시 덮어쓴다.
- 그래서 RPC를 부르는 동안만 그 트랜잭션에 `set local session_replication_role = replica`를 건다. 이 연결의 이 트랜잭션에서만
  사용자 트리거가 건너뛰어지고, 다른 연결(upsert_report, 웹)은 그대로다. 끝나면 `origin`으로 되돌린다.
  - 건너뛰는 트리거: `set_updated_at`, 이력(`reports_keep_revision`), 봇·키 가드, 캐시 열 가드. 이 쓰기는 캐시 열만 바꾸고
    행 잠금·version·키 확인을 이미 했으므로 이 트리거들이 할 일이 없다.
- 같은 트랜잭션에서 RPC 뒤 `updated_at`·version이 잠갔을 때 값 그대로인지 다시 확인한다. 다르면 되돌리고 `write-failed:ts-guard`.
- Supabase에서는 `postgres` 역할이 supautils(`privileged_role_allowed_configs`)로 `session_replication_role`을 바꿀 수 있다.
- **시작 전 점검(preflight).** 이 설정을 바꿀 수 없는 역할이면 `--write`·`--rollback`은 아무것도 쓰지 않고 종료 코드 2로 멈춘다.
  dry-run은 요약의 `updatedAtPreserved`에 이유를 적는다.
  - 그때의 대안(모두 PM 결정 필요): (1) 이 설정을 바꿀 수 있는 역할로 연결, (2) 마이그레이션으로 `set_updated_at`이
    `mowa.render_cache_write` GUC가 켜진 UPDATE에서는 `updated_at`을 두라고 바꾸기, (3) `updated_at`이 바뀌는 것을 받아들이기.
- 건너뛰는 행:
  - 보관된 행.
  - 이미 최신인 행: 키가 현재 버전이고 내용 해시가 새 렌더와 같다. 그래서 다시 돌려도 쓰기 0이다.
  - 200KB(`MAX_REPORT_BYTES`) 초과 행: `skippedTooLarge`에 넣는다. 화면도 "너무 길다" 문구이고, 기존 값은 그대로 둔다. 정상 종료다.
- 렌더 오류·쓰기 오류: `failures`에 넣고 종료 코드 1. 오류는 코드만 남는다.

## 실행

```sh
# 1) dry-run(기본). 세션이 읽기 전용이라 쓰기가 일어날 수 없다
DATABASE_URL=… node scripts/backfill-render-cache/run.mjs --summary ~/backfill-dry.json

# 2) 실제 쓰기. 배치마다 쓰기 전에 직전 캐시 값을 스냅샷(JSONL, 권한 600)에 덧붙이고 fsync한다
DATABASE_URL=… node scripts/backfill-render-cache/run.mjs --write

# 3) 되돌리기. 백필 뒤 바뀐 리포트(version이나 키가 다름)는 건너뛴다
DATABASE_URL=… node scripts/backfill-render-cache/run.mjs --rollback ~/mowa-backfill-snapshots
```

- 옵션:
  - `--batch N`: 기본 50, 최대 500.
  - `--limit N`: 앞에서 N건만.
  - `--verbose`: 대상·건너뜀 행마다 id와 바이트를 한 줄씩.
  - `--summary 파일`: 요약 JSON을 파일로도 쓴다.
  - `--snapshot 파일`: 스냅샷 경로.
- 값이 필요한 옵션에 `--`로 시작하는 값을 주면 거부한다.
- 스냅샷 위치:
  - 생략하면 **저장소 밖** `~/mowa-backfill-snapshots/render-cache-<시각>.jsonl`에 만든다. 이미 있는 파일은 덮어쓰지 않는다.
  - 다시 쓸 행이 0건이면 파일을 만들지 않는다(요약의 `snapshot`이 `null`).
  - 저장소 안에 두지 않는다. `backfill-snapshots/`·`backfill-*.json`은 gitignore돼 있다.
  - 스냅샷에는 직전 캐시 HTML이 들어 있다. 작업이 끝나면 안전한 곳에 보관하거나 지운다.
- **중단 후 재개했다면 스냅샷이 여러 개다.** 되돌릴 때는 모두 넘긴다.
  - 폴더 하나 또는 `--rollback a.jsonl --rollback b.jsonl`.
  - 스크립트가 실행 시각·순번으로 **최신 쓰기부터 거꾸로** 모두 되돌린다. 넘기는 순서는 상관없다.
  - 하나만 넘기면 나머지 실행이 쓴 값은 남는다.

## 요약 출력(JSON)

| 필드                                           | 뜻                                                                                |
| ---------------------------------------------- | --------------------------------------------------------------------------------- |
| `scanned` / `upToDate` / `targets` / `written` | 읽은 행 / 이미 최신 / 다시 쓸 행 / 실제로 쓴 행 (dry-run이면 0)                   |
| `skippedChanged`                               | 읽은 뒤 쓰기 전에 바뀌어 쓰지 않은 행 수와 id                                     |
| `skippedTooLarge`                              | 200KB 초과로 건너뛴 행 수와 id                                                    |
| `overRerenderLimit`                            | `body_md` 24,576바이트 초과인 대상(읽기 경로가 다시 렌더하지 않는 리포트) 수와 id |
| `failures`                                     | `{id, reason}`: `render-fallback`, `no-body`, `write-failed:<코드>`               |
| `bytes`                                        | 대상의 body_md 합계·최대, 새 캐시 합계·최대(바이트)                               |
| `byPrevRenderer`                               | 대상의 이전 렌더러 버전별 건수(`fe15-r4`, `none` 등)                              |
| `updatedAtPreserved`                           | `true`, 또는 `updated_at`을 지킬 수 없는 이유(dry-run에서만 보임)                 |
| `snapshot`                                     | 만든 스냅샷 경로. 쓴 행이 없으면 `null`                                           |

rollback 요약은 `entries` / `restored` / `alreadyRestored`(이미 직전 값이라 쓰지 않음) / `skippedChanged` / `missing` / `failures`다.
종료 코드: 0 정상, 1 `failures` 있음, 2 `DATABASE_URL` 없음 또는 preflight 실패(`updated_at`을 지킬 수 없음).

## 테스트

- `core.spec.ts`(모의 저장소)가 확인하는 것:
  - dry-run, write, 재실행 쓰기 0, rollback 복원.
  - 끼어든 upsert 건너뛰기, 재개 후 여러 스냅샷 rollback.
  - 200KB 건너뛰기, 인자 검사, 두 번째 rollback 쓰기 0(`alreadyRestored`).
- `pg.spec.ts`는 `BACKFILL_TEST_DATABASE_URL`이 있을 때만 돈다.
  - 일회용 클러스터에만 붙는다: 루프백, `mowa_local_*` DB, 예약 포트가 아님.
  - **빈 DB가 필요하다.** `run.mjs --write/--rollback`은 DB의 모든 리포트를 대상으로 하므로, 이 파일이 만든 행 말고 다른 리포트가
    있으면 시작하지 않는다.
  - `run.mjs` 단계(dry-run → write → 재실행 → rollback → 두 번째 rollback)를 확인한다.
  - 각 단계 전후 `updated_at`이 마이크로초까지 같고, 같은 날짜 '최신' 순서(`report_date desc, updated_at desc`)가 그대로인지 본다.
  - `session_replication_role`을 바꿀 수 없는 역할에서 preflight가 거부하는지 본다.
  - 동시 upsert를 두 가지로 확인한다: 읽기·쓰기 사이에 끼워 넣기, 그리고 열린 upsert 트랜잭션이 잡은 행 잠금을 기다린 뒤 건너뛰기.
  - 끝나면(실패해도 afterAll에서) 이 파일이 넣은 리포트·이력·두 테스트 사용자를 모두 지워 빈 DB로 되돌린다.
    행 잠금 테스트가 중간에 실패해도 열어 둔 upsert를 롤백하고, afterAll은 남은 트랜잭션부터 롤백한 뒤 정리한다(30초 한도).

```sh
initdb -D /tmp/bf -U postgres --auth=trust && pg_ctl -D /tmp/bf -o "-p 55451 -c listen_addresses=127.0.0.1" start
psql -h 127.0.0.1 -p 55451 -U postgres -c 'create database mowa_local_backfill'
MOWA_DB_PORT=55451 MOWA_DB_NAME=mowa_local_backfill node scripts/local-stack-up.mjs
BACKFILL_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55451/mowa_local_backfill pnpm exec vitest run scripts/backfill-render-cache
```
