#!/usr/bin/env bash
set -euo pipefail
: "${VACLEANER_STAGING_DATABASE_URL:?isolated staging connection required}"
export PGCONNECT_TIMEOUT=10
db="$VACLEANER_STAGING_DATABASE_URL"
[[ "$db" == *jdthhqxzfpvosfdxwfem* ]] || { echo "Expected R4 staging connection"; exit 1; }
psql "$db" -XAt -v ON_ERROR_STOP=1 -c "select exists(select 1 from vacleaner_stage.identity)" | grep -qx t
tmp=$(mktemp -d)
holder=""
cleanup(){ if [[ -n "$holder" ]]; then kill "$holder" 2>/dev/null || true; wait "$holder" 2>/dev/null || true; fi; rm -rf "$tmp"; }
trap cleanup EXIT
psql "$db" -XAt -v ON_ERROR_STOP=1 >"$tmp/holder" 2>&1 <<'SQL' &
begin;
select pg_advisory_xact_lock(hashtext('vacleaner-slot-reservation-v1'));
select 'LOCK_HELD';
select pg_sleep(15);
rollback;
SQL
holder=$!
for i in $(seq 1 100); do
  grep -qx LOCK_HELD "$tmp/holder" && break
  kill -0 "$holder" 2>/dev/null || { cat "$tmp/holder"; exit 1; }
  sleep 0.1
done
grep -qx LOCK_HELD "$tmp/holder"
result=$(psql "$db" -XAt -v ON_ERROR_STOP=1 -c "select pg_try_advisory_xact_lock(hashtext('vacleaner-slot-reservation-v1'))")
[[ "$result" == f ]] || { echo "FAIL: lock was not held during contender"; exit 1; }
wait "$holder"
holder=""
psql "$db" -XAt -v ON_ERROR_STOP=1 -c "select pg_try_advisory_xact_lock(hashtext('vacleaner-slot-reservation-v1'))" | grep -qx t
echo "PASS: independent sessions exclude each other and release transaction lock"
# This is a mutex primitive test, not a concurrent acquisition/booking RPC test.
