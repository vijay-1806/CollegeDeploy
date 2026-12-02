import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const configPaths = [
  'src/main/resources/application.properties',
  'src/main/resources/application.yml',
  'src/main/resources/application.yaml'
];

export function normalizeRepository(input) {
  if (typeof input !== 'string' || input.length > 300) throw Error('Enter a GitHub repository URL or owner/repository');
  const value = input.trim();
  const url = /^https:\/\/github\.com\/([\w-]+\/[\w.-]+)\/?$/i.exec(value);
  if (url) return url[1].replace(/\.git$/i, '');
  return value;
}

export function validateSource(repo, branch) {
  if (typeof repo !== 'string' || !/^[\w-]{1,39}\/[\w.-]{1,100}$/.test(repo) ||
      repo.endsWith('/.') || repo.endsWith('/..')) throw Error('Use owner/repository on GitHub');
  if (typeof branch !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,119}$/.test(branch) ||
      branch.includes('..') || branch.includes('//') || branch.endsWith('/') ||
      branch.split('/').some(part => part.startsWith('.') || part.endsWith('.lock'))) {
    throw Error('Invalid Git branch');
  }
}

export function analyzeFiles(files) {
  const pom = (files['pom.xml'] ?? '').replace(/<!--[\s\S]*?-->/g, '');
  const config = configPaths.map(path => files[path] ?? '').join('\n');
  const java = pom.match(/<(?:java.version|maven.compiler.release)>\s*(\d+)\s*</)?.[1];
  const dependency = name => pom.includes('<artifactId>' + name + '</artifactId>');
  const checks = [];
  function check(id, pass, hint, severity = 'fail') {
    checks.push({id, status: pass ? 'pass' : severity, ...(pass ? {} : {hint})});
  }
  check('maven', !!pom, 'Add a Maven pom.xml. Gradle is not supported by this template.');
  check('java', java === '21', 'Set <java.version>21</java.version>.');
  check('spring', /<groupId>org\.springframework\.boot<\/groupId>/.test(pom), 'Add a Spring Boot parent or dependency.');
  check('postgres', dependency('postgresql'), 'Add org.postgresql:postgresql.');
  for (const [key, env] of [['url','URL'], ['username','USERNAME'], ['password','PASSWORD']]) {
    const assignment = new RegExp('^\\s*(?:spring\\.datasource\\.)?' + key + '\\s*[:=]\\s*["\']?\\$\\{[A-Z][A-Z0-9_]*\\}', 'm');
    check('db-' + key, assignment.test(config), 'Use spring.datasource.' + key + '=${SPRING_DATASOURCE_' + env + '}.');
  }
  check('actuator', dependency('spring-boot-starter-actuator'), 'Add spring-boot-starter-actuator.');
  check('prometheus', dependency('micrometer-registry-prometheus'), 'Add micrometer-registry-prometheus.', 'warn');
  const portValue = config.match(/^\s*(?:server\.)?port\s*[:=]\s*(\d+)\s*$/m)?.[1];
  const port = portValue ? Number(portValue) : 8080;
  check('port', port === 8080, 'Set server.port=8080 for the approved template.');
  check('secret', !/^\s*[\w.-]*(?:password|secret|token|api[-_.]?key)\s*[:=]\s*["']?(?!\$\{)(?:[\w/@!.-]{2,})/im.test(config), 'Replace literal configuration credentials with environment variables.');
  check('dockerfile', files.Dockerfile !== undefined, 'Use the approved template Dockerfile.', 'warn');
  return {
    ready: checks.every(item => item.status !== 'fail'),
    score: Math.round(100 * checks.filter(item => item.status === 'pass').length / checks.length),
    checks, port,
    dockerfile: files.Dockerfile === undefined ? 'template' : 'present',
    steps: ['analyze','clone','build','scan','provision_db','inject_secrets','run','health_check','route','attach_monitoring','live']
  };
}

export async function analyzeRepository(repo, branch, github) {
  validateSource(repo, branch);
  const metadata = await github('/repos/' + repo);
  if (metadata.private || metadata.size > 20 * 1024) throw Error('Only public repositories up to 20 MiB are supported');
  const directory = await mkdtemp(join(tmpdir(), 'college-analyze-'));
  const env = {PATH: process.env.PATH, HOME: directory, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0'};
  const git = args => exec('git', args, {cwd: directory, env, timeout: 30_000, maxBuffer: 256 * 1024});
  try {
    await git(['-c','core.hooksPath=/dev/null','-c','http.followRedirects=false','clone','--no-checkout','--depth=1','--single-branch','--no-tags','--branch',branch,'--','https://github.com/'+repo+'.git','.']);
    const commit = (await git(['rev-parse','HEAD'])).stdout.trim();
    const files = {};
    for (const path of ['pom.xml', 'build.gradle', 'build.gradle.kts', ...configPaths, 'Dockerfile']) {
      const {stdout} = await git(['ls-tree', 'HEAD', '--', path]);
      if (!stdout.startsWith('100644 blob ') && !stdout.startsWith('100755 blob ')) continue;
      files[path] = (await git(['show','HEAD:'+path])).stdout;
    }
    return {commit, ...analyzeFiles(files)};
  } catch {
    throw Error('Repository clone or inspection failed. Check the branch and file sizes.');
  } finally {
    await rm(directory, {recursive:true,force:true});
  }
}
