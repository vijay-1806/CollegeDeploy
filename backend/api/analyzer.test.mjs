import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { analyzeFiles, validateSource } from './analyzer.mjs';

async function fixture(name) {
  const files = {};
  for (const path of ['pom.xml','build.gradle','Dockerfile','src/main/resources/application.properties']) {
    try { files[path] = await readFile(new URL('../../samples/'+name+'/'+path,import.meta.url),'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return analyzeFiles(files);
}

test('approved sample passes and plans the deployment path',async () => {
  const result = await fixture('passing');
  assert.equal(result.ready,true);
  assert.equal(result.score,100);
  assert.equal(result.steps.at(-1),'live');
});
for (const [name,rule] of Object.entries({
  'missing-actuator':'actuator','hardcoded-db-password':'secret',
  'wrong-build-tool':'maven','no-env-db-config':'db-url'
})) {
  test(name+' fails the expected rule',async () => {
    const result = await fixture(name);
    assert.equal(result.ready,false);
    assert.ok(result.checks.some(check => check.id===rule && check.status==='fail'));
    assert.ok(!JSON.stringify(result).includes('dummy-test-password'));
  });
}
test('repository and branch input cannot inject Git flags or change GitHub host',() => {
  validateSource('college/example','feature/new-api');
  for (const [repo,branch] of [['https://example.org/a','main'],['owner/example','--upload-pack=x'],['owner/example','a/../b']]) {
    assert.throws(() => validateSource(repo,branch));
  }
});
