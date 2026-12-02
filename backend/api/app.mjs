import Fastify from 'fastify';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { analyzeRepository, normalizeRepository, validateSource } from './analyzer.mjs';

export function createApp({origin,clientId,clientSecret,db,queue}) {
const app = Fastify({bodyLimit:4096});
const hash = token => createHash('sha256').update(token).digest('hex');
const random = () => randomBytes(32).toString('base64url');
const cookies = request => Object.fromEntries((request.headers.cookie ?? '').split(';').map(part => {
  const at = part.indexOf('=');
  return [part.slice(0,at).trim(),part.slice(at+1)];
}).filter(([key]) => key));
const cookie = (name,value,maxAge) =>
  name+'='+value+'; HttpOnly; SameSite=Lax; Path=/; Max-Age='+maxAge+
    (origin.startsWith('https:') ? '; Secure' : '');
const callback = origin+'/auth/github/callback';
const admins = new Set((process.env.ADMIN_GITHUB_IDS ?? '').split(',').filter(Boolean));
const faculty = new Set((process.env.FACULTY_GITHUB_IDS ?? '').split(',').filter(Boolean));

async function github(path, token) {
  const response = await fetch('https://api.github.com'+path,{
    headers:{Accept:'application/vnd.github+json','User-Agent':'CollegeDeploy',
      ...(token ? {Authorization:'Bearer '+token} : {})},
    redirect:'error',signal:AbortSignal.timeout(10_000)
  });
  if (!response.ok) throw Error('GitHub API request failed ('+response.status+')');
  return response.json();
}
async function authenticate(request, reply) {
  if (request.method !== 'GET' && request.headers.origin !== origin) {
    return reply.code(403).send({error:'Unexpected request origin'});
  }
  const token = cookies(request).cd_session ?? '';
  if (!/^[\w-]{43}$/.test(token)) return reply.code(401).send({error:'Sign in with GitHub'});
  const {rows:[user]} = await db.query(
    'SELECT owner,login,role FROM sessions WHERE token_hash=$1 AND expires>now()', [hash(token)]);
  if (!user) return reply.code(401).send({error:'Session expired'});
  request.user = user;
}

app.get('/health',async () => ({ok:true}));
app.get('/demo', async (_request, reply) => reply
  .header('Content-Security-Policy', "default-src 'none'; connect-src 'self'")
  .type('text/html; charset=utf-8')
  .send('<!doctype html><html lang="en"><meta charset="utf-8"><title>CollegeDeploy demo</title><h1>CollegeDeploy demo</h1><p>Run the Phase 3 test in Developer Tools.</p></html>'));

app.get('/auth/github',async (_request,reply) => {
  const state = random();
  reply.header('Set-Cookie',cookie('cd_oauth',state,600));
  return reply.redirect('https://github.com/login/oauth/authorize?'+new URLSearchParams({
    client_id:clientId,redirect_uri:callback,state,scope:''
  }));
});
app.get('/auth/github/callback',async (request,reply) => {
  const {state,code} = request.query;
  reply.header('Set-Cookie',cookie('cd_oauth','',0));
  if (!state || state !== cookies(request).cd_oauth || typeof code !== 'string') {
    return reply.code(400).send({error:'Invalid GitHub sign-in state'});
  }
  const response = await fetch('https://github.com/login/oauth/access_token',{
    method:'POST', headers:{Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(10_000),
    body:new URLSearchParams({client_id:clientId,client_secret:clientSecret,code,redirect_uri:callback})
  });
  const {access_token:token} = await response.json();
  if (!response.ok || !token) return reply.code(401).send({error:'GitHub sign-in failed'});
  const identity = await github('/user',token);
  if (!Number.isSafeInteger(identity.id) || typeof identity.login !== 'string') throw Error('Invalid GitHub identity');
  const owner = String(identity.id);
  const session = random();
  await db.query('DELETE FROM sessions WHERE expires <= now()');
  await db.query('INSERT INTO sessions(token_hash,owner,login,role) VALUES($1,$2,$3,$4)',
    [hash(session),owner,identity.login,admins.has(owner) ? 'admin' : faculty.has(owner) ? 'faculty' : 'student']);
  reply.header('Set-Cookie',[cookie('cd_oauth','',0),cookie('cd_session',session,28800)]);
  return reply.redirect('/api/me');
});

app.register(async api => {
  api.addHook('preHandler',authenticate);
  api.get('/me',async request => request.user);
  api.post('/logout',async (request,reply) => {
    await db.query('DELETE FROM sessions WHERE token_hash=$1',[hash(cookies(request).cd_session)]);
    return reply.header('Set-Cookie',cookie('cd_session','',0)).code(204).send();
  });
  api.get('/repos',async request => {
    const page = Math.min(100,Math.max(1,Number.parseInt(request.query.page,10) || 1));
    const repos = await github('/users/'+encodeURIComponent(request.user.login)+'/repos?per_page=50&page='+page);
    return repos.map(repo => ({repo:repo.full_name,branch:repo.default_branch}));
  });
  api.get('/projects',async request =>
    (await db.query('SELECT * FROM projects WHERE owner=$1 ORDER BY created_at DESC LIMIT 100',[request.user.owner])).rows);
  api.post('/projects',async (request,reply) => {
    const {slug,repo:input,branch,template='spring-postgres'} = request.body ?? {};
    if (typeof slug !== 'string' || !/^[a-z][a-z0-9-]{0,30}$/.test(slug) || template !== 'spring-postgres') {
      return reply.code(400).send({error:'Invalid slug or template'});
    }
    let repo;
    try { repo = normalizeRepository(input); validateSource(repo,branch); }
    catch(error) { return reply.code(400).send({error:error.message}); }
    const {rows:[project]} = await db.query(
      'INSERT INTO projects(id,owner,slug,repo,branch,template) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',
      [randomUUID(),request.user.owner,slug,repo,branch,template]);
    return reply.code(201).send(project);
  });
  const findProject = async request => (await db.query(
    'SELECT * FROM projects WHERE id::text=$1 AND owner=$2',[request.params.id,request.user.owner])).rows[0];
  let analysisRunning = false;
  api.post('/projects/:id/analyze',async (request,reply) => {
    const project = await findProject(request);
    if (!project) return reply.code(404).send({error:'Project not found'});
    if (analysisRunning) return reply.code(429).send({error:'Analysis worker busy'});
    analysisRunning = true;
    try {
      const analysis = await analyzeRepository(project.repo,project.branch,github);
      await db.query('UPDATE projects SET analysis=$1 WHERE id=$2',[analysis,project.id]);
      return analysis;
    } catch (error) { return reply.code(422).send({error:error.message}); }
    finally { analysisRunning = false; }
  });
  api.get('/projects/:id/deployments',async (request,reply) => {
    const project = await findProject(request);
    if (!project) return reply.code(404).send({error:'Project not found'});
    const {rows} = await db.query(
      'SELECT * FROM deployments WHERE project_id=$1 ORDER BY created_at DESC,id DESC LIMIT 50',[project.id]);
    return rows;
  });
  api.post('/projects/:id/deployments',async (request,reply) => {
    const project = await findProject(request);
    if (!project) return reply.code(404).send({error:'Project not found'});
    if (request.user.role !== 'admin' || request.body?.mode !== 'trusted-sample') {
      return reply.code(403).send({error:'Phase 3 deployment is limited to the administrator’s bundled sample demo'});
    }
    const id = randomUUID();
    await db.query('INSERT INTO deployments(id,project_id,slug) VALUES($1,$2,$3)',
      [id,project.id,'api-'+randomBytes(6).toString('hex')]);
    try { await queue.add('trusted-sample',{id},{jobId:id,removeOnComplete:50,removeOnFail:50}); }
    catch {
      await db.query(
        `WITH failed AS (
           UPDATE deployments SET status='failed' WHERE id=$1 AND status='queued' RETURNING id
         )
         INSERT INTO deployment_events(deployment_id,step,status,message)
         SELECT id,'queue','failed','Deployment queue unavailable' FROM failed`, [id]);
      return reply.code(503).send({error:'Deployment queue unavailable',id});
    }
    return reply.code(202).send({id,status:'queued',mode:'trusted-sample'});
  });

  const findDeployment = async request => (await db.query(
    'SELECT d.* FROM deployments d JOIN projects p ON p.id=d.project_id WHERE d.id::text=$1 AND p.owner=$2',
    [request.params.id,request.user.owner])).rows[0];
  api.get('/deployments/:id',async (request,reply) =>
    await findDeployment(request) ?? reply.code(404).send({error:'Deployment not found'}));
  api.get('/deployments/:id/events',async (request,reply) => {
    const deployment = await findDeployment(request);
    if (!deployment) return reply.code(404).send({error:'Deployment not found'});
    let cursor = request.headers['last-event-id'] ?? '0';
    if (!/^\d{1,18}$/.test(cursor)) return reply.code(400).send({error:'Invalid event cursor'});
    reply.hijack();
    reply.raw.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache',
      'X-Accel-Buffering':'no'});
    reply.raw.write(': connected\n\n');
    // Closing after 60 seconds bounds idle connections. EventSource reconnects with its cursor.
    const deadline = Date.now()+60_000;
    let heartbeat = Date.now()+15_000;
    try {
      while (!reply.raw.destroyed && Date.now()<deadline) {
        const {rows} = await db.query(
          'SELECT * FROM deployment_events WHERE deployment_id=$1 AND id>$2 ORDER BY id LIMIT 100',
          [deployment.id,cursor]);
        for (const row of rows) {
          cursor = row.id;
          const event = {deploymentId:row.deployment_id,step:row.step,status:row.status,
            message:row.message,timestamp:row.timestamp};
          if (!reply.raw.write('id: '+cursor+'\ndata: '+JSON.stringify(event)+'\n\n')) return;
          if (event.status === 'failed' || (event.step === 'live' && event.status === 'success')) return;
        }
        if (Date.now() >= heartbeat) {
          if (!reply.raw.write(': heartbeat\n\n')) return;
          heartbeat = Date.now()+15_000;
        }
        await new Promise(resolve => setTimeout(resolve,800));
      }
    } catch {
      request.log.warn('Deployment event stream interrupted');
    } finally { reply.raw.end(); }
  });
},{prefix:'/api'});

app.setErrorHandler((error,_request,reply) => {
  if (error.code === '23505') return reply.code(409).send({error:'Project slug already exists'});
  if (error.statusCode >= 400 && error.statusCode < 500) return reply.code(error.statusCode).send({error:'Invalid request'});
  console.error('API request failed:',error.code ?? error.name);
  return reply.code(500).send({error:'Request failed'});
});
return app;
}
