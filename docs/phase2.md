# Phase 2 — prebuilt sample checkpoint
This checkpoint adds private database provisioning, per-project proxy networks, routing, HTTP readiness, encrypted state and explicit cleanup.
It is NOT Phase 2 acceptance: isolated source builds, Trivy (Phase 3), durable rollback recovery, and full runtime testing remain outstanding.
Only the trusted prebuilt Phase 1 sample is supported.
Core tests passed using Node 22 experimental type stripping (no TypeScript typecheck). Docker integration and dependency compilation are unverified.

Extract separately from the working Phase 1 directory; keep Phase 1 running.
From this archive's CollegeDeploy root:
export SECRETS_KEY="$(openssl rand -hex 32)"
bash infra/test-phase2.sh
Expected URL: http://demo2.localhost
The script installs dependencies and compiles before deploying.
Retain SECRETS_KEY securely. Do not commit or share it.
If tests fail, send the output; do not continue manually.
After a successful demo, intentionally delete its database and containers:
cd backend
npm run cleanup -- demo2
The shared sample image and Phase 1 resources are retained.
Runtime limits: 512 MiB app + 256 MiB dedicated database per project.
Docker administrators are trusted. Do not use this checkpoint for student submissions.
