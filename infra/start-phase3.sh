#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
env_file="$PWD/.phase3.env"
if [[ ! -f "$env_file" ]]; then
  cat > "$env_file" <<SETTINGS
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
ADMIN_GITHUB_IDS=
CD_API_DB_PASSWORD=$(openssl rand -hex 24)
SECRETS_KEY=$(openssl rand -hex 32)
SETTINGS
  echo "Created .phase3.env. Set the three GitHub fields and rerun."
  exit 0
fi
# Node loads dotenv values without executing shell commands in the file.
node --env-file="$env_file" -e '
for (const name of ["GITHUB_CLIENT_ID","GITHUB_CLIENT_SECRET","ADMIN_GITHUB_IDS"]) {
  if (!process.env[name]) throw Error("Set "+name+" in .phase3.env");
}
if (!/^[a-f0-9]{48}$/.test(process.env.CD_API_DB_PASSWORD ?? "") ||
    !/^[a-f0-9]{64}$/.test(process.env.SECRETS_KEY ?? "")) throw Error("Invalid generated secrets");
'
docker info >/dev/null
docker compose --env-file "$env_file" -f infra/compose.phase3.yaml up -d --wait
(cd backend && npm ci --no-audit && npm test)
cd backend/api
npm ci --no-audit
npm test
exec node --env-file="$env_file" server.mjs
