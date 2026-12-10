#!/usr/bin/env bash
# B12/B13 estimated 가드 트리거의 실제 PG 테스트 러너. 로컬 전용(기본 127.0.0.1:54330 mowa_local_b12). 운영·원격 금지.
# 선행: MOWA_DB_PORT=… MOWA_DB_NAME=… node scripts/local-stack-up.mjs (마이그레이션 20261210130000 포함 적용).
set -eo pipefail
HOST=${PGHOST:-127.0.0.1}; PORT=${PGPORT:-54330}; DB=${PGDATABASE:-mowa_local_b12}; USER_=${PGUSER:-postgres}
case "$DB" in mowa_local*) ;; *) echo "refusing: DB name must start with mowa_local" >&2; exit 2;; esac
if [ "$HOST" != "127.0.0.1" ]; then echo "refusing: local isolated cluster only" >&2; exit 2; fi
HERE=$(cd "$(dirname "$0")" && pwd)
P="psql -v ON_ERROR_STOP=1 -X -q -tA -h $HOST -p $PORT -U $USER_ -d $DB"
$P -tA -c "select 1 from pg_trigger where tgname='b_market_indicators_estimated_guard' and not tgisinternal" | grep -q 1 \
  || { echo "refusing: migration 20261210130000 is not applied on $DB" >&2; exit 3; }
echo "# market_indicators estimated guard  $(date '+%F %T %Z')  target=$HOST:$PORT/$DB"
$P -f "$HERE/market_indicators_estimated.psql" 2>&1 | sed -e 's/^psql:[^ ]*: //' -e '/^$/d'
echo "# DONE"
