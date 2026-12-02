# Phase 2 source-build acceptance

Extract separately and run from the CollegeDeploy directory.

```bash
bash infra/test-phase2.sh --source-build
```

Docker must be running with the Phase 1 Traefik container and the PostgreSQL 17
image already available. The script starts the existing proxy if needed. Maven
requires outbound network access for dependencies. The first build may also pull
the Maven and Java runtime images.

The command builds the bundled sample, deploys it under a unique hostname,
checks its HTTP response for the PostgreSQL query result, and deletes that run's
test containers, networks, database volume, and image. It checks that the project
resources have disappeared before removing the local deployment record. The
script prints the saved report path. Running without the flag keeps the earlier
prebuilt-image demo behavior.

Maven runs as a non-root user with a read-only root filesystem, no host mounts
or Docker socket, bounded temporary storage, and limits on memory, CPU, process
count and time. The trusted runtime Dockerfile copies the built JAR without
executing it during image assembly. The sample builder uses up to 1 GiB and
exits before the 512 MiB app and 256 MiB database start.

This build path is restricted to the bundled trusted fixture. Maven has ordinary
Docker bridge egress to resolve dependencies, and container isolation shares the
host kernel. Arbitrary student source remains out of scope for this test.
TypeScript and unit tests were verified separately. Docker acceptance requires
the above run on the host because daemon access is restricted in the workspace.
