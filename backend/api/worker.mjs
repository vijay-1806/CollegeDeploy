import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const backend = fileURLToPath(new URL('../', import.meta.url));

export async function scanImage(image, warn) {
  // CLI reads the local Docker image and updates its vulnerability DB as needed.
  const {stdout} = await exec(process.env.TRIVY_BIN || 'trivy',
    ['image','--image-src','docker','--quiet','--format','json','--severity','HIGH,CRITICAL',
     '--scanners','vuln','--timeout','5m',image],
    {timeout:330_000,maxBuffer:12*1024*1024});
  const result = JSON.parse(stdout);
  if (!Array.isArray(result.Results) || !result.Results.length) throw Error('Trivy produced no scan results');
  const findings = result.Results.flatMap(item => item.Vulnerabilities ?? []);
  const critical = findings.filter(item => item.Severity === 'CRITICAL').length;
  const high = findings.filter(item => item.Severity === 'HIGH').length;
  if (high) await warn(high + ' HIGH vulnerabilities');
  if (critical || (high && process.env.TRIVY_FAIL_HIGH === 'yes')) {
    throw Error('Scan blocked image (' + critical + ' CRITICAL, ' + high + ' HIGH)');
  }
}

const stages = {
  create_network:'provision_db', create_volume:'provision_db', start_database:'provision_db',
  database_readiness:'provision_db', provision_role:'provision_db', inject_secrets:'inject_secrets',
  start_app:'run', http_readiness:'health_check', route:'route'
};

async function deploySample(slug, image, progress) {
  const child = spawn(process.execPath, ['dist/cli.js',slug,image], {
    cwd:backend, env:{...process.env,TRUSTED_SAMPLE_ONLY:'yes'}, stdio:['ignore','pipe','ignore']
  });
  const done = new Promise((resolve,reject) => {
    child.once('error',reject);
    child.once('close',resolve);
  });
  // Handle the rejection even if it arrives before stdout iteration finishes.
  done.catch(() => {});
  child.stdout.setEncoding('utf8');
  let remainder = '';
  try {
    for await (const chunk of child.stdout) {
      remainder += chunk;
      const lines = remainder.split('\n');
      remainder = lines.pop();
      for (const line of lines) {
        if (Object.hasOwn(stages,line)) await progress(stages[line]);
      }
    }
    if (await done !== 0) throw Error('Local deploy engine failed. Check the host deployment prerequisites.');
  } finally {
    if (child.exitCode === null) child.kill();
  }
}

const operations = {
  build: slug => exec('bash',['../infra/build-phase2-sample.sh',slug],
    {cwd:backend,timeout:960_000,maxBuffer:1024*1024}),
  scan: scanImage,
  deploy: deploySample,
  removeImage: image => exec('docker',['image','rm',image],{timeout:30_000})
};

export function deploymentWorker(db, run = operations) {
  return async ({data:{id}}) => {
    const {rows:[deployment]} = await db.query(
      "UPDATE deployments SET status='running' WHERE id=$1 AND status='queued' RETURNING slug", [id]);
    if (!deployment) return;

    let current;
    const event = (step,status,message) => db.query(
      'INSERT INTO deployment_events(deployment_id,step,status,message) VALUES ($1,$2,$3,$4)',
      [id,step,status,message]);
    const finish = (status, step, eventStatus, message) => db.query(
      `WITH updated AS (
         UPDATE deployments SET status=$2 WHERE id=$1 AND status='running' RETURNING id
       )
       INSERT INTO deployment_events(deployment_id,step,status,message)
       SELECT id,$3,$4,$5 FROM updated`,
      [id,status,step,eventStatus,message]);

    async function progress(step) {
      if (current === step) return;
      if (current) await event(current,'success','Step completed');
      current = step;
      await event(step,'running','Step started');
    }

    const image = 'collegedeploy-local:'+deployment.slug;
    let built = false;
    let deployed = false;
    try {
      await progress('build');
      await run.build(deployment.slug);
      built = true;
      await progress('scan');
      await run.scan(image, message => event('scan','running',message));
      await progress('provision_db');
      await run.deploy(deployment.slug,image,progress);
      deployed = true;
      await progress('live');
    } catch (error) {
      if (deployed) throw error;
      if (built) {
        try { await run.removeImage(image); }
        catch { await event(current ?? 'build','running','Image cleanup failed. Inspect '+image); }
      }
      const message = String(error?.message ?? '');
      const safe = /^(Scan blocked image|Local deploy engine failed|Trivy produced no)/.test(message)
        ? message : 'Deployment step failed. Check local Trivy, Docker and database prerequisites.';
      await finish('failed',current ?? 'build','failed',safe);
      return;
    }
    await finish('live','live','success','http://'+deployment.slug+'.localhost');
  };
}
