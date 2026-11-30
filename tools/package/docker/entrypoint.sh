#!/bin/sh
# `docker run IMAGE assess ...`; a leading `safetrip` / `remiel` word is also accepted.
set -eu
case "${1:-}" in safetrip|remiel) shift ;; esac
cli=$(cat /app/.cli-path)
# Started as root with a bind mount owned by a normal user: drop to that user, so outputs are
# writable and correctly owned. Otherwise (root-owned mount, e.g. Docker Desktop, or --user) run as is.
if [ "$(id -u)" = 0 ]; then
  owner_uid=$(stat -c %u /work)
  owner_gid=$(stat -c %g /work)
  if [ "$owner_uid" != 0 ]; then
    exec setpriv --reuid="$owner_uid" --regid="$owner_gid" --clear-groups node "$cli" "$@"
  fi
fi
exec node "$cli" "$@"
