# CollegeDeploy Phase 3 API checkpoint

Keep the working Phase 1 Traefik container and PostgreSQL image. Extract this
archive separately. Use Node 22+, Docker Compose, Git, and the Trivy CLI on the
Ubuntu host. Trivy is needed when starting a deployment. The server and its
PostgreSQL and Redis ports listen on loopback.

1. Register a GitHub OAuth App in GitHub settings. Set Homepage URL to
   http://127.0.0.1:3000 and Authorization callback URL to
   http://127.0.0.1:3000/auth/github/callback.
2. Run `bash infra/start-phase3.sh`. It generates a private `.phase3.env` file
   on the first run.
3. Fill in `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` and `ADMIN_GITHUB_IDS` in
   that file. The last value is your numeric GitHub user ID, not your username.
   If your GitHub CLI is signed in, `gh api user --jq .id` returns the ID.
   Keep the generated secrets for subsequent runs.
4. Rerun `bash infra/start-phase3.sh`. Once Fastify is listening, open
   http://127.0.0.1:3000/auth/github. The redirect shows your identity and role.

Open your browser console on the signed-in API page. Change the repository
and branch to a public GitHub repository and run:

```js
const post = async (path, data = {}) => {
  const response = await fetch('/api' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  const result = await response.json();
  if (!response.ok) throw Error(JSON.stringify(result));
  return result;
};
const project = await post('/projects', {
  slug: 'demo-' + Date.now(),
  repo: 'https://github.com/YOUR_GITHUB_OWNER/YOUR_REPO',
  branch: 'main'
});
console.log(await post('/projects/' + project.id + '/analyze'));
const deployment = await post('/projects/' + project.id + '/deployments', {
  mode: 'trusted-sample'
});
const stream = new EventSource('/api/deployments/' + deployment.id + '/events');
stream.onmessage = ({ data }) => {
  const event = JSON.parse(data);
  console.log(event);
  if (event.status === 'failed' || (event.step === 'live' && event.status === 'success')) stream.close();
};
```

A deploy request runs the **bundled sample**, separately from analysis of the
selected repository. The admin-only worker builds it and scans the local image
before provisioning. A CRITICAL finding stops the run. HIGH findings are
reported and can be made blocking with `TRIVY_FAIL_HIGH=yes` in the environment.
Trivy must be able to refresh its vulnerability database. A successful event
contains the app URL. The deployment status endpoint returns the Docker project
slug. Use `GET /api/projects/:id/deployments` to find recent runs for a project.
The event stream accepts `Last-Event-ID` so clients can resume from the last
event they received. Use the Phase 2 `npm run cleanup -- SLUG` from backend to delete a demo
and its database. Remove its dedicated image with
`docker image rm collegedeploy-local:SLUG`.

GitHub sign-in uses cookie-bound OAuth state and stores only the account identity
and a hashed session token. Repository analysis supports public repositories and
heuristic configuration checks. It reads selected files from a shallow clone
without checking out source. The 20 MiB GitHub metadata check is a prefilter,
not a hard filesystem quota. This checkpoint uses Node ESM for the API and retains
the TypeScript deployment CLI. It does not expose untrusted source deployment.
Stalled work after abrupt host termination may require operator cleanup. Phase 4
UI and monitoring are outside this checkpoint.

Validation includes fixture checks, injected HTTP tests, and a stubbed scan gate.
A live OAuth callback, queue, PostgreSQL and actual Trivy run still require host
verification.
