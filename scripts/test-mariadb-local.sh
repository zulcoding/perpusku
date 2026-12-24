#!/usr/bin/env bash
# Local MariaDB test run with guaranteed datadir cleanup.
# Datadir lives on workspace disk (.tmp/), never /tmp (512M tmpfs filled by ~113MiB/run).
# Usage: MARIADB_HOME=/path/to/mariadb scripts/test-mariadb-local.sh [bun test args...]
set -euo pipefail
unset CDPATH
cd "$(dirname "$0")/.."

BIN="${MARIADB_HOME:+$MARIADB_HOME/bin/}"
# Resolve relative MARIADB_HOME now: server later execs from inside datadir.
case "$BIN" in ""|/*) ;; *) BIN="$PWD/$BIN" ;; esac
MARIADBD="${BIN}mariadbd"; command -v "$MARIADBD" >/dev/null || MARIADBD="${BIN}mysqld"
INSTALL_DB="${BIN}mariadb-install-db"; command -v "$INSTALL_DB" >/dev/null || INSTALL_DB="${BIN}mysql_install_db"
CLIENT="${BIN}mariadb"; command -v "$CLIENT" >/dev/null || CLIENT="${BIN}mysql"
for c in "$MARIADBD" "$INSTALL_DB" "$CLIENT"; do
  command -v "$c" >/dev/null || { echo "missing $c (set MARIADB_HOME)"; exit 1; }
done
# Server execs from inside datadir: pin its resolved path absolute (relative
# PATH entries would otherwise re-resolve against datadir).
MARIADBD="$(command -v "$MARIADBD")"
case "$MARIADBD" in /*) ;; *) MARIADBD="$PWD/$MARIADBD" ;; esac

mkdir -p .tmp
DATADIR="$(mktemp -d "$PWD/.tmp/pk-maria.XXXXXX")"
# Socket path must stay under sun_path limit (107B): server binds relative
# name from inside datadir, client/wait use short repo-relative path.
SOCK=".tmp/$(basename "$DATADIR")/mysql.sock"
PORT="${PK_MARIA_PORT:-13306}"
PID=""
CLEANED=0
cleanup() {
  trap '' INT TERM
  [ "$CLEANED" = 1 ] && return
  CLEANED=1
  [ -n "$PID" ] && kill "$PID" 2>/dev/null || true
  [ -n "$PID" ] && wait "$PID" 2>/dev/null || true
  rm -rf "$DATADIR"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

"$INSTALL_DB" --no-defaults --datadir="$DATADIR" --auth-root-authentication-method=normal --skip-test-db >/dev/null
(cd "$DATADIR" && exec "$MARIADBD" --no-defaults --datadir="$DATADIR" --socket=mysql.sock --port="$PORT" \
  --bind-address=127.0.0.1 --pid-file="$DATADIR/mysql.pid" --skip-grant-tables=0) &
PID=$!
for _ in $(seq 1 50); do [ -S "$SOCK" ] && break; sleep 0.2; done
"$CLIENT" --no-defaults --protocol=SOCKET --socket="$SOCK" -uroot -e \
  "CREATE DATABASE perpusku_test; CREATE USER 'perpusku_test'@'127.0.0.1' IDENTIFIED BY 'perpusku_test';
   GRANT ALL ON perpusku_test.* TO 'perpusku_test'@'127.0.0.1'; FLUSH PRIVILEGES;"
# Bind TCP target to this instance: fail closed if port answers from another
# server (e.g. inherited skip-networking would leave TCP to a stale instance).
TCP_DATADIR="$(MYSQL_PWD=perpusku_test "$CLIENT" --no-defaults --protocol=TCP -h127.0.0.1 -P"$PORT" -uperpusku_test -N -e 'SELECT @@datadir')"
[ "${TCP_DATADIR%/}" = "$DATADIR" ] || { echo "TCP port $PORT datadir '$TCP_DATADIR' != '$DATADIR'; refusing"; exit 1; }
export TEST_MARIADB_URL="mysql://perpusku_test:perpusku_test@127.0.0.1:$PORT/perpusku_test?connectTimeout=5000"
bun scripts/check-mariadb.js
bun test "$@"
echo "MariaDB local test done; datadir $DATADIR removed by trap."
