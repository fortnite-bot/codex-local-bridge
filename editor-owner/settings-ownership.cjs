const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');
function prepareOverride(runtime, current, next, settingsFile) {
  const file = path.join(runtime, 'editor-override.json');
  let value;
  try {
    value = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (
      value.version !== 1 ||
      !Array.isArray(value.ownedValues) ||
      typeof value.settingsFile !== 'string'
    )
      throw Error('Invalid override record');
  } catch (error) {
    if (error.code !== 'ENOENT') throw Error('Bridge override ownership requires review.');
    value = {
      version: 1,
      previousPresent: current !== undefined,
      previousValue: current === undefined ? null : current,
      settingsFile,
      ownedValues: []
    };
  }
  if (
    value.settingsFile !== settingsFile ||
    (value.ownedValues.length && current !== next && !value.ownedValues.includes(current))
  )
    return false;
  if (!value.ownedValues.includes(next)) value.ownedValues.push(next);
  const temporary = file + '.' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
  return true;
}
module.exports = { prepareOverride };
