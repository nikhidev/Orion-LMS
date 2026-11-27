#!/usr/bin/env bash
set -euo pipefail
source="${1:?Provide a backup file}"
target="orion_restore_$(date +%s)_$$"
test -s "$source"
docker compose exec -T db createdb -U orion "$target"
trap 'docker compose exec -T db dropdb -U orion "$target"' EXIT
docker compose exec -T db pg_restore -U orion --exit-on-error -d "$target" < "$source"
docker compose exec -T db psql -U orion -d "$target" -v ON_ERROR_STOP=1 -c 'SELECT version FROM schema_migrations ORDER BY version; SELECT count(*) AS courses FROM courses;'
