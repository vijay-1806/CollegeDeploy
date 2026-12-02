import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.mjs';

const origin = 'http://127.0.0.1:3000';
const cookie = 'cd_session='+'a'.repeat(43);

function appWithRole(role) {
  return createApp({origin,clientId:'example',clientSecret:'example',queue:{},db:{
    async query(sql, params) {
      if (sql.startsWith('SELECT owner')) return {rows:[{owner:'123',login:'test',role}]};
      if (sql.startsWith('SELECT * FROM projects WHERE id')) {
        assert.deepEqual(params,['mine','123']);
        return {rows:[{id:'mine'}]};
      }
      if (sql.includes('JOIN projects')) {
        assert.deepEqual(params,['another-users-deployment','123']);
        return {rows:[]};
      }
      throw Error('Unexpected query: '+sql);
    }
  }});
}

test('OAuth starts with a cookie-bound state and empty scope',async () => {
  const app = appWithRole('student');
  try {
    const response = await app.inject('/auth/github');
    assert.equal(response.statusCode,302);
    const location = new URL(response.headers.location);
    assert.equal(location.hostname,'github.com');
    assert.equal(location.searchParams.get('scope'),'');
    assert.match(response.headers['set-cookie'],new RegExp('cd_oauth='+location.searchParams.get('state')));
    assert.equal((await app.inject('/auth/github/callback?state=wrong&code=example')).statusCode,400);
  } finally { await app.close(); }
});

test('project and event access requires authentication, ownership and origin',async () => {
  const app = appWithRole('student');
  try {
    assert.equal((await app.inject('/api/me')).statusCode,401);
    const start = {method:'POST',url:'/api/projects/mine/deployments',payload:{mode:'trusted-sample'}};
    assert.equal((await app.inject({...start,headers:{cookie}})).statusCode,403);
    assert.equal((await app.inject({...start,headers:{cookie,origin}})).statusCode,403);
    assert.equal((await app.inject({url:'/api/deployments/another-users-deployment/events',headers:{cookie}})).statusCode,404);
  } finally { await app.close(); }
});

test('project creation accepts a pasted GitHub clone URL', async () => {
  const db = {async query(sql, params) {
    if (sql.startsWith('SELECT owner')) return {rows:[{owner:'123',login:'test',role:'student'}]};
    assert.match(sql, /^INSERT INTO projects/);
    assert.equal(params[3], 'student/semester-app');
    return {rows:[{id:params[0],repo:params[3]}]};
  }};
  const app = createApp({origin,clientId:'example',clientSecret:'example',queue:{},db});
  try {
    const response = await app.inject({method:'POST',url:'/api/projects',headers:{cookie,origin},
      payload:{slug:'semester-app',repo:'https://github.com/student/semester-app.git',branch:'main'}});
    assert.equal(response.statusCode,201);
    assert.equal(response.json().repo,'student/semester-app');
  } finally { await app.close(); }
});

test('authorized SSE resumes after the supplied event ID and closes on completion', async () => {
  const db = {async query(sql, params) {
    if (sql.startsWith('SELECT owner')) return {rows:[{owner:'123',login:'test',role:'admin'}]};
    if (sql.includes('JOIN projects')) return {rows:[{id:'mine'}]};
    assert.deepEqual(params,['mine','6']);
    return {rows:[{id:'7',deployment_id:'mine',step:'live',status:'success',
      message:'http://api-test.localhost',timestamp:'2026-11-11T12:00:00.000Z'}]};
  }};
  const app = createApp({origin,clientId:'example',clientSecret:'example',queue:{},db});
  try {
    const response = await app.inject({url:'/api/deployments/mine/events',headers:{cookie,'last-event-id':'6'}});
    assert.equal(response.statusCode,200);
    assert.match(response.headers['content-type'],/^text\/event-stream/);
    assert.match(response.body,/id: 7\ndata: /);
    assert.match(response.body,/"status":"success"/);
  } finally { await app.close(); }
});
