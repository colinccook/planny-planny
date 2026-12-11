#!/usr/bin/env bash
set -euo pipefail

if [[ "${1:-}" != --reset-disposable-local-stack ]]; then
  echo 'Pass --reset-disposable-local-stack only for an expendable local Supabase project.' >&2
  exit 2
fi

if [[ "$(docker inspect --format '{{index .Config.Labels "com.supabase.cli.workdir"}}' supabase_db_planny-planny)" != "$PWD" ]]; then
  echo 'The local Supabase container does not belong to this checkout.' >&2
  exit 2
fi

supabase db reset --local --version 20261210000001
docker exec -i supabase_db_planny-planny psql -U postgres -q < tests/database/document-upgrade-fixture.sql
supabase migration up --local
docker exec -i supabase_db_planny-planny psql -U postgres -q < tests/database/document-upgrade-verify.sql
