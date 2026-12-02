
import Docker from 'dockerode';
import {request} from 'node:http';
import {readFile,mkdir,writeFile,unlink} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {resolve} from 'node:path';
import {slug,seal,limits} from './core.js';
const docker=new Docker();
let stage='preflight';
const secrets:string[]=[];
function safe(error:unknown){let s=error instanceof Error?error.message:String(error);for(const v of secrets)if(v)s=s.split(v).join('[REDACTED]');return s.replace(/[a-fA-F0-9]{48,}/g,'[REDACTED]');}
async function httpReady(host:string){return new Promise<boolean>((resolve)=>{
 const r=request({hostname:'127.0.0.1',port:80,path:'/',headers:{Host:host},timeout:2000},res=>{res.resume();resolve(res.statusCode===200);});
 r.on('timeout',()=>r.destroy());r.on('error',()=>resolve(false));r.end();
});}
const [nameArg,image,template='spring-postgres']=process.argv.slice(2);
async function main(){
 const name=slug(nameArg??'');slug(template);
 if(!image || process.env.TRUSTED_SAMPLE_ONLY!=='yes')throw Error('Phase 2 preview requires TRUSTED_SAMPLE_ONLY=yes and a prebuilt trusted sample image');
 if(!/^[a-fA-F0-9]{64}$/.test(process.env.SECRETS_KEY??''))throw Error('Invalid encryption key');
 secrets.push(process.env.SECRETS_KEY??'');
 const key=Buffer.from(process.env.SECRETS_KEY??'','hex');if(key.length!==32)throw Error('SECRETS_KEY must contain 64 hexadecimal characters');
 const spec=JSON.parse(await readFile(resolve('../templates',template,'template.yaml'),'utf8'));
 const map=JSON.parse(await readFile(resolve('../templates',template,'env.map.yaml'),'utf8'));
 await mkdir('.state',{recursive:true,mode:0o700});
 const lock='.state/'+name+'.lock';
 await docker.getImage(image).inspect();await docker.getImage('postgres:17-bookworm').inspect();
 const proxy=docker.getContainer('collegedeploy-traefik-1');
 const proxyInfo=await proxy.inspect();
 if(!proxyInfo.State.Running){await proxy.start();console.log('Started existing Phase 1 Traefik');}
 await writeFile(lock,'reserved',{flag:'wx',mode:0o600});
 const labels={project:name,owner:'phase2',managedBy:'CollegeDeploy'};
 const clean:Array<()=>Promise<unknown>>=[];
 try{
 stage='create_network';console.log(stage);
 const net=await docker.createNetwork({Name:'cd-'+name,Internal:true,Labels:labels});clean.push(()=>net.remove());
 const volumeName='cd-'+name+'-'+randomBytes(8).toString('hex');
 stage='create_volume';console.log(stage);
 await docker.createVolume({Name:volumeName,Labels:labels});clean.push(()=>docker.getVolume(volumeName).remove());
 const admin=randomBytes(24).toString('hex'),password=randomBytes(24).toString('hex');
 secrets.push(admin,password);
 stage='start_database';console.log(stage);
 const db=await docker.createContainer({name:'cd-'+name+'-db',Image:'postgres:17-bookworm',User:'postgres',Labels:labels,Env:['POSTGRES_PASSWORD='+admin],HostConfig:{...limits(268435456,500000000,64),ReadonlyRootfs:false,NetworkMode:net.id,Mounts:[{Type:'volume',Source:volumeName,Target:'/var/lib/postgresql/data'}]}});
 clean.push(()=>db.remove({force:true}));await db.start();
 async function sql(command:string){
 const e=await db.exec({Env:['PGPASSWORD='+admin],Cmd:['psql','-h','127.0.0.1','-U','postgres','-v','ON_ERROR_STOP=1','-c',command],AttachStdout:true,AttachStderr:true});
 const stream=await e.start({});for await(const _ of stream){}
 if((await e.inspect()).ExitCode!==0)throw Error('Database provisioning failed');
 }
 stage='database_readiness';console.log(stage);
 let ready=false;
 for(let i=0;i<60;i++){try{await sql('SELECT 1');ready=true;break;}catch{await new Promise(r=>setTimeout(r,1000));}}
 if(!ready){
 const log=await db.logs({stdout:true,stderr:true,tail:40});
 console.error(safe(log.toString()));
 throw Error('Database TCP readiness timed out');
 }
 stage='provision_role';console.log(stage);
 await sql("CREATE ROLE app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '"+password+"'");
 await sql('CREATE DATABASE app OWNER app');
 await sql('REVOKE CONNECT ON DATABASE postgres FROM PUBLIC');
 await sql('REVOKE CONNECT ON DATABASE template1 FROM PUBLIC');
 await sql('REVOKE ALL ON DATABASE app FROM PUBLIC');
 console.log('inject_secrets');
 const env=Object.entries({DB_URL:'jdbc:postgresql://cd-'+name+'-db:5432/app',DB_USER:'app',DB_PASSWORD:password}).map(([k,v])=>map[k]+'='+v);
 stage='connect_proxy';console.log(stage);
 const edge=await docker.createNetwork({Name:'cd-'+name+'-edge',Internal:true,Labels:labels});
 clean.push(()=>edge.remove());
 await edge.connect({Container:proxy.id});
 clean.push(()=>edge.disconnect({Container:proxy.id,Force:true}));
 const routeLabels={...labels,'traefik.enable':'true','traefik.docker.network':'cd-'+name+'-edge',
 ['traefik.http.routers.'+name+'.rule']:'Host(`'+name+'.localhost`) && !PathPrefix(`/actuator`)',
 ['traefik.http.services.'+name+'.loadbalancer.server.port']:String(spec.port)};
 stage='start_app';console.log(stage);
 const app=await docker.createContainer({name:'cd-'+name,Image:image,Env:env,User:'10001:10001',Labels:routeLabels,HostConfig:{...limits(spec.memory,spec.cpus,spec.pids),NetworkMode:net.id}});
 clean.push(()=>app.remove({force:true}));
 await edge.connect({Container:app.id});await app.start();
 stage='http_readiness';console.log(stage);
 let live=false;
 for(let i=0;i<60;i++){
 try {
 if(await httpReady(name+'.localhost')){live=true;break;}
 }catch{}
 await new Promise(r=>setTimeout(r,1000));
 }
 if(!live){
 const info=await app.inspect();
 console.error(JSON.stringify({running:info.State.Running,exitCode:info.State.ExitCode,oomKilled:info.State.OOMKilled}));
 console.error(safe((await app.logs({stdout:true,stderr:true,tail:40})).toString()));
 console.error(safe((await proxy.logs({stdout:true,stderr:true,tail:20})).toString()));
 throw Error('HTTP readiness timed out');
 }

 await mkdir('.state',{recursive:true,mode:0o700});
 await writeFile('.state/'+name+'.json',JSON.stringify({name,app:app.id,db:db.id,network:net.id,edge:edge.id,volume:volumeName,secrets:seal(JSON.stringify({admin,password}),key)}),{mode:0o600,flag:'wx'});
 console.log('route');
 console.log(JSON.stringify({status:'live',project:name,app:app.id,url:'http://'+name+'.localhost'}));
 } catch (error) {
  let rollbackFailed = false;
  for (const undo of clean.reverse()) {
   try { await undo(); }
   catch (failure) {
    rollbackFailed = true;
    console.error('Cleanup: '+safe(failure));
   }
  }
  if (!rollbackFailed) await unlink(lock);
  else console.error('Retained project lock. Inspect resources labelled project='+name);
  throw error;
 }
}
main().catch(error=>{console.error('Deployment failed at '+stage+': '+safe(error));process.exitCode=1;});
