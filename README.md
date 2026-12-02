# CollegeDeploy — Phase 1
Only the hardcoded, trusted Maven sample is implemented. Later phase directories are reserved.
Prerequisites: Linux, Docker Engine + Compose, curl, port 80 available.
Run from the repository root:
```bash
export SAMPLE_DB_PASSWORD="$(openssl rand -hex 24)"
bash infra/test-phase1.sh
```
Open http://sample.localhost . If local DNS does not resolve it, use the test's curl --resolve option.
Keep the same password when restarting an existing database volume. No secrets are committed.
Stop with: docker compose -f infra/compose.yaml down
Data is retained. Add -v only to intentionally erase the sample database.

## Architecture
```mermaid
flowchart TD
 B["Browser: sample.localhost"] --> T["Traefik: localhost port 80"]
 T --> A["Spring Boot: non-root"]
 A --> D["Private PostgreSQL"]
 T -. "Trusted control access" .-> E["Docker Engine"]
```
## Test and resource scope
The integration test builds, starts, retries the real HTTP endpoint, verifies SELECT 1 and blocks public actuator routing. It prints actual container RAM with docker stats.
Runtime limits total 896 MiB; actual usage must be measured. Maven build memory is additional and not capped by Compose runtime limits. Monitoring is deferred to Phase 5.
Images are version-tagged, not immutable digest pins.

## Prepare the sample repository
Use Maven and Java 21. Include Spring Web, JDBC, PostgreSQL driver, Actuator and Prometheus registry.
Read datasource configuration from the three SPRING_DATASOURCE environment variables.
Listen on port 8080. Never commit passwords.

## Threat model and Phase 1 boundary
This phase runs ONLY the supplied trusted sample. Do not onboard untrusted repositories.
Application has no socket, host mounts, capabilities or public ports; writable temporary storage is bounded.
The private DB network excludes Traefik. The sample DB bootstrap account is a superuser inside its dedicated DB container; least-privilege role provisioning is Phase 2.
Traefik alone mounts the Docker socket. Read-only mounting does NOT restrict Docker API operations; compromise of this trusted component can compromise the host.
Build isolation, build time/resource limits, image scanning, secret encryption and adversarial multi-tenant testing are NOT implemented yet. They must precede untrusted onboarding.
A shared kernel is not an absolute security boundary. Host administrators remain trusted.
Local-only HTTP is intentional; production DNS and HTTPS are deferred.
