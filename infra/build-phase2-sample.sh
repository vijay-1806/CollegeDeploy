#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
project=${1:?Pass a disposable project slug}
[[ "$project" =~ ^[a-z][a-z0-9-]{0,30}$ ]] || exit 2
builder="cd-$project-build"
image="collegedeploy-local:$project"
context=$(mktemp -d)
container_id_file="$context/builder.id"
cleanup() {
  if [[ -s "$container_id_file" ]]; then
    docker rm -f "$(cat "$container_id_file")" >/dev/null || {
      echo "Could not remove builder $builder" >&2
      return 1
    }
  fi
  rm -rf -- "$context"
}
trap cleanup EXIT

echo "Building bundled Maven sample with a 1 GiB memory limit" >&2
tar -C samples/passing -cf - pom.xml src |
  timeout --kill-after=10s 10m docker run --interactive --name "$builder" \
    --cidfile "$container_id_file" \
    --label "project=$project" --label managedBy=CollegeDeploy \
    --user 10001:10001 --read-only --cap-drop ALL \
    --security-opt no-new-privileges --pids-limit 128 --cpus 1 \
    --memory 1g --memory-swap 1g --ulimit fsize=134217728 \
    --tmpfs /build:rw,nosuid,nodev,exec,size=384m,mode=1777 \
    --tmpfs /tmp:rw,nosuid,nodev,exec,size=32m,mode=1777 \
    --workdir /build -e HOME=/build -e MAVEN_CONFIG=/build/.m2 \
    -e 'JAVA_TOOL_OPTIONS=-Duser.home=/build -XX:MaxRAMPercentage=50 -XX:ActiveProcessorCount=1' \
    --entrypoint /bin/sh maven:3.9.11-eclipse-temurin-21 -ec '
      tar -xf -
      mvn -B -ntp -Dstyle.color=never -Dmaven.repo.local=/build/.m2/repository package >&2
      cat target/sample-1.0.0.jar
    ' > "$context/app.jar"
test -s "$context/app.jar"
docker rm "$(cat "$container_id_file")" >/dev/null
rm -- "$container_id_file"
cp templates/spring-postgres/Dockerfile.runtime "$context/Dockerfile"
# The final image only copies the JAR. No application code runs during assembly.
timeout --kill-after=10s 5m docker build --network none --tag "$image" "$context"
