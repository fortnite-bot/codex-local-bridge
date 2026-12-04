const fs = require('node:fs'),
  path = require('node:path');
function installationPaths(extensionPath) {
  const config = JSON.parse(fs.readFileSync(path.join(extensionPath, 'bridge.json'), 'utf8'));
  if (typeof config.install !== 'string' || !path.isAbsolute(config.install))
    throw Error('Bridge companion template is unconfigured. Complete local Bridge setup first.');
  if (config.layout === undefined)
    return {
      root: config.install,
      payload: config.install,
      runtime: path.join(config.install, 'runtime'),
      id: null
    };
  if (config.layout !== 1) throw Error('Unsupported Bridge installation layout.');
  const state = JSON.parse(fs.readFileSync(path.join(config.install, 'installation.json'), 'utf8'));
  if (
    state.format !== 1 ||
    !/^[a-f0-9-]{36}$/.test(state.id) ||
    !state.active ||
    !/^[a-zA-Z0-9][a-zA-Z0-9.-]{0,100}$/.test(state.active.id)
  )
    throw Error('The active Bridge payload is unavailable.');
  return {
    root: config.install,
    payload: path.join(config.install, 'versions', state.active.id),
    runtime: path.join(config.install, 'data'),
    id: state.id,
    updating: Boolean(state.transaction)
  };
}
module.exports = { installationPaths };
