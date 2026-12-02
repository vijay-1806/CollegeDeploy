#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
docker compose config --quiet
docker compose up -d --build
for attempt in {1..60}; do
  if body=$(curl --fail --silent --resolve sample.localhost:80:127.0.0.1 http://sample.localhost/); then
    [[ "$body" == *'"database":1'* && "$body" == *'CollegeDeploy sample'* ]] || exit 1
    [[ "$(curl -s -o /dev/null -w '%{http_code}' --resolve sample.localhost:80:127.0.0.1 http://sample.localhost/actuator/prometheus)" == 404 ]]
    echo "PASS: routed application, database query, private actuator endpoint"
    docker stats --no-stream
    exit 0
  fi
  sleep 2
done
echo "FAIL: application unavailable after 120 seconds" >&2
exit 1
