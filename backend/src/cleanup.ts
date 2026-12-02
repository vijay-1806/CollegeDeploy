import Docker from 'dockerode';
import { readFile, rm } from 'node:fs/promises';
import { slug } from './core.js';

const docker = new Docker();

async function ifPresent<T>(operation: () => Promise<T>): Promise<T | undefined> {
  try {
    return await operation();
  } catch (error) {
    if ((error as {statusCode?: number}).statusCode !== 404) throw error;
  }
}

async function main() {
  const name = slug(process.argv[2] ?? '');
  const path = '.state/' + name + '.json';
  const state = JSON.parse(await readFile(path, 'utf8'));
  if (state.name !== name) throw Error('State mismatch');

  function checkOwner(labels?: Record<string, string>) {
    if (labels?.project !== name || labels.managedBy !== 'CollegeDeploy') {
      throw Error('Resource ownership mismatch');
    }
  }

  const containers = [state.app, state.db].map(id => docker.getContainer(id));
  const networks = [state.edge, state.network].map(id => docker.getNetwork(id));
  const volume = docker.getVolume(state.volume);

  for (const container of containers) {
    const info = await ifPresent(() => container.inspect());
    if (!info) continue;
    checkOwner(info.Config.Labels);
    await ifPresent(() => container.remove({force:true}));
  }
  for (const network of networks) {
    const info = await ifPresent(() => network.inspect());
    if (!info) continue;
    checkOwner(info.Labels);
    for (const [id, endpoint] of Object.entries(info.Containers ?? {})) {
      if (endpoint.Name !== 'collegedeploy-traefik-1') {
        throw Error('Unexpected endpoint on project network');
      }
      await network.disconnect({Container:id, Force:true});
    }
    await ifPresent(() => network.remove());
  }
  const volumeInfo = await ifPresent(() => volume.inspect());
  if (volumeInfo) {
    checkOwner(volumeInfo.Labels);
    await ifPresent(() => volume.remove());
  }

  const remaining = await Promise.all([
    ...containers.map(container => ifPresent(() => container.inspect())),
    ...networks.map(network => ifPresent(() => network.inspect())),
    ifPresent(() => volume.inspect())
  ]);
  if (remaining.some(Boolean)) throw Error('Project resources still exist');
  await rm(path);
  await rm('.state/' + name + '.lock', {force:true});
  console.log('Verified removal of project containers, networks and database volume.');
}

main().catch(error => {
  console.error('Cleanup stopped. Deployment state remains available for retry.', error?.statusCode ?? error?.message);
  process.exitCode = 1;
});
