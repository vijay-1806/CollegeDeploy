#!/usr/bin/env bash
set -euo pipefail
umask 077
mode=${1:---prebuilt}
case "$mode" in
  --prebuilt|--source-build) ;;
  *) echo "Usage: $0 [--prebuilt|--source-build]" >&2; exit 2 ;;
esac
cd "$(dirname "$0")/.."
mkdir -p backend/.state
chmod 700 backend/.state
if [ ! -s backend/.state/secrets.key ]; then
  (umask 077; openssl rand -hex 32 > backend/.state/secrets.key)
fi
export SECRETS_KEY="$(cat backend/.state/secrets.key)"
mkdir -p reports
report="$PWD/reports/phase2-$(date +%Y%m%d-%H%M%S).log"
exec > >(tee "$report") 2>&1
trap 'echo "Run ended. Report: $report"' EXIT
docker info >/dev/null
docker image inspect postgres:17-bookworm >/dev/null
cd backend
npm ci --no-audit
npm test
project="demo-$(openssl rand -hex 6)"
image=collegedeploy-sample
if [[ "$mode" == --source-build ]]; then
  bash ../infra/build-phase2-sample.sh "$project"
  image="collegedeploy-local:$project"
fi
echo "Project: $project"
TRUSTED_SAMPLE_ONLY=yes npm run deploy -- "$project" "$image"
body=$(curl --noproxy "*" --max-time 10 --fail --silent --show-error --resolve "$project.localhost:80:127.0.0.1" "http://$project.localhost/")
[[ "$body" == *'"database":1'* ]]
echo "PASS: real HTTP response and database query"
if [[ "$mode" == --source-build ]]; then
  npm run cleanup -- "$project"
  docker image rm "$image"
  echo "PASS: source build, deployment, database query and cleanup"
else
  echo "Open http://$project.localhost"
fi
if [[ "$mode" == --prebuilt ]]; then
  echo "To delete this test app and its data: cd backend && npm run cleanup -- $project"
fi
docker stats --no-stream
