import fs from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'acorn';
import { jsonFile } from './install-files.mjs';
export function restoreOwnedSetting(source, record) {
  const tokens = [],
    tree = parse('(\n' + source + '\n)', { ecmaVersion: 2022, onToken: tokens }),
    object = tree.body[0]?.expression;
  if (tree.body.length !== 1 || object?.type !== 'ObjectExpression')
    throw Error('The editor settings format requires manual review.');
  function valid(node) {
    if (node.type === 'Literal') {
      try {
        JSON.parse(node.raw);
        return true;
      } catch {
        return false;
      }
    }
    if (
      node.type === 'UnaryExpression' &&
      node.operator === '-' &&
      node.argument.type === 'Literal'
    )
      return typeof node.argument.value === 'number';
    if (node.type === 'ArrayExpression') return node.elements.every((item) => item && valid(item));
    if (node.type === 'ObjectExpression')
      return node.properties.every(
        (prop) =>
          prop.type === 'Property' &&
          !prop.computed &&
          prop.kind === 'init' &&
          prop.key.type === 'Literal' &&
          typeof prop.key.value === 'string' &&
          valid(prop.key) &&
          valid(prop.value)
      );
    return false;
  }
  if (!valid(object)) throw Error('The editor settings are not supported JSON with comments.');
  const matches = object.properties.filter((prop) => prop.key.value === 'chatgpt.cliExecutable');
  if (matches.length > 1) throw Error('Duplicate editor overrides require manual review.');
  const property = matches[0];
  if (
    !property ||
    property.value.type !== 'Literal' ||
    !record.ownedValues.includes(property.value.value)
  )
    return { changed: false, source };
  const offset = 2;
  if (record.previousPresent)
    return {
      changed: true,
      source:
        source.slice(0, property.value.start - offset) +
        JSON.stringify(record.previousValue) +
        source.slice(property.value.end - offset)
    };
  const ranges = [[property.start - offset, property.end - offset]],
    after = tokens.find(
      (token) => token.type.label === ',' && token.start >= property.end && token.start < object.end
    ),
    before = [...tokens]
      .reverse()
      .find(
        (token) =>
          token.type.label === ',' && token.end <= property.start && token.start > object.start
      );
  if (after) ranges.push([after.start - offset, after.end - offset]);
  else if (before) ranges.push([before.start - offset, before.end - offset]);
  let result = source;
  for (const [start, end] of ranges.sort((a, b) => b[0] - a[0]))
    result = result.slice(0, start) + result.slice(end);
  return { changed: true, source: result };
}
export async function restoreEditorOverride(data) {
  const record = await jsonFile(path.join(data, 'editor-override.json'), null);
  if (!record) return { changed: false };
  if (
    record.version !== 1 ||
    !Array.isArray(record.ownedValues) ||
    typeof record.settingsFile !== 'string' ||
    !path.isAbsolute(record.settingsFile) ||
    path.basename(record.settingsFile) !== 'settings.json'
  )
    throw Error('Editor override ownership requires review.');
  const source = await fs.readFile(record.settingsFile, 'utf8'),
    result = restoreOwnedSetting(source, record);
  if (!result.changed) return result;
  const temporary = record.settingsFile + '.bridge-restore.tmp';
  try {
    await fs.writeFile(temporary, result.source, { flag: 'wx', mode: 0o600 });
    if ((await fs.readFile(record.settingsFile, 'utf8')) !== source)
      throw Error('Editor settings changed during uninstall.');
    await fs.rename(temporary, record.settingsFile);
  } finally {
    await fs.rm(temporary, { force: true });
  }
  return { changed: true };
}
