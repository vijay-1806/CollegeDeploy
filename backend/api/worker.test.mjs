import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanImage } from './worker.mjs';

test('Trivy gate warns for HIGH, blocks CRITICAL and fails closed for empty reports',async () => {
  const directory = await mkdtemp(join(tmpdir(),'cd-trivy-test-'));
  const binary = join(directory,'trivy');
  process.env.TRIVY_BIN = binary;
  const savedPolicy = process.env.TRIVY_FAIL_HIGH;
  delete process.env.TRIVY_FAIL_HIGH;
  const stub = async (result) => writeFile(binary,"#!/bin/sh\nprintf '%s' '"+JSON.stringify(result)+"'\n",{mode:0o700});
  try {
    const warnings = [];
    const warn = message => warnings.push(message);
    await stub({Results:[{Vulnerabilities:[{Severity:'HIGH'}]}]});
    await scanImage('fixture:local',warn);
    assert.deepEqual(warnings,['1 HIGH vulnerabilities']);
    process.env.TRIVY_FAIL_HIGH = 'yes';
    await assert.rejects(scanImage('fixture:local',warn),/Scan blocked image/);
    delete process.env.TRIVY_FAIL_HIGH;
    await stub({Results:[{Vulnerabilities:[{Severity:'CRITICAL'}]}]});
    await assert.rejects(scanImage('fixture:local',warn),/1 CRITICAL/);
    await stub({Results:[]});
    await assert.rejects(scanImage('fixture:local',warn),/no scan results/);
  } finally {
    delete process.env.TRIVY_BIN;
    if (savedPolicy === undefined) delete process.env.TRIVY_FAIL_HIGH;
    else process.env.TRIVY_FAIL_HIGH = savedPolicy;
    await rm(directory,{recursive:true,force:true});
  }
});

import { deploymentWorker } from './worker.mjs';

test('a blocked scan removes its image, records failure and skips provisioning', async () => {
  const queries = [];
  const db = {async query(sql, params) {
    queries.push({sql,params});
    return {rows:[{slug:'api-test'}]};
  }};
  const operations = {
    async build(slug) { assert.equal(slug,'api-test'); },
    async scan() { throw Error('Scan blocked image (1 CRITICAL, 0 HIGH)'); },
    async deploy() { assert.fail('A blocked image must never be deployed'); },
    async removeImage(image) { assert.equal(image,'collegedeploy-local:api-test'); }
  };
  await deploymentWorker(db,operations)({data:{id:'demo'}});
  assert.deepEqual(queries.at(-1).params,['demo','failed','scan','failed','Scan blocked image (1 CRITICAL, 0 HIGH)']);
  assert.match(queries.at(-1).sql,/UPDATE deployments[\s\S]+INSERT INTO deployment_events/);
  assert.ok(queries.every(({params}) => !params.includes('provision_db')));
});

test('successful deployment persists the live URL and terminal status together', async () => {
  const queries = [];
  const db = {async query(sql, params) {
    queries.push({sql,params});
    return {rows:[{slug:'api-test'}]};
  }};
  const operations = {
    async build() {},
    async scan() {},
    async deploy(_slug,_image,progress) { await progress('run'); await progress('health_check'); },
    async removeImage() { assert.fail('Keep the live image'); }
  };
  await deploymentWorker(db,operations)({data:{id:'demo'}});
  assert.deepEqual(queries.at(-1).params,['demo','live','live','success','http://api-test.localhost']);
  assert.match(queries.at(-1).sql,/UPDATE deployments[\s\S]+INSERT INTO deployment_events/);
});
