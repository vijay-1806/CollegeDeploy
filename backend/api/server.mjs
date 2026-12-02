import pg from 'pg';
import { Queue, Worker } from 'bullmq';
import { readFile } from 'node:fs/promises';
import { createApp } from './app.mjs';
import { deploymentWorker } from './worker.mjs';

const databaseUrl = process.env.DATABASE_URL ??
  (process.env.CD_API_DB_PASSWORD
    ? 'postgresql://collegedeploy:'+encodeURIComponent(process.env.CD_API_DB_PASSWORD)+'@127.0.0.1:5433/collegedeploy'
    : undefined);
const origin = new URL(process.env.PUBLIC_ORIGIN ?? 'http://127.0.0.1:3000').origin;
const clientId = process.env.GITHUB_CLIENT_ID;
const clientSecret = process.env.GITHUB_CLIENT_SECRET;
if (!clientId || !clientSecret || !databaseUrl ||
    !/^[0-9a-f]{64}$/i.test(process.env.SECRETS_KEY ?? '')) {
  throw Error('Set GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, DATABASE_URL and a 64-digit hex SECRETS_KEY');
}
const db = new pg.Pool({connectionString:databaseUrl,max:5});
await db.query(await readFile(new URL('schema.sql',import.meta.url),'utf8'));
const redis = new URL(process.env.REDIS_URL ?? 'redis://127.0.0.1:6380');
const connection = {host:redis.hostname,port:Number(redis.port || 6379),
  ...(redis.password ? {password:decodeURIComponent(redis.password)} : {}),
  ...(redis.username ? {username:decodeURIComponent(redis.username)} : {}),
  ...(redis.protocol === 'rediss:' ? {tls:{}} : {})};
const queue = new Queue('collegedeploy',{connection});
const worker = new Worker('collegedeploy',deploymentWorker(db),{connection,concurrency:1});
worker.on('error', () => console.error('Deployment queue unavailable'));

const app = createApp({origin,clientId,clientSecret,db,queue});
await app.listen({host:'127.0.0.1',port:Number(new URL(origin).port || 3000)});
