import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {projectFiles} from '../scripts/check-files.mjs';
import {checkRelease} from '../scripts/check-release.mjs';
import {checkDocs} from '../scripts/check-docs.mjs';
import {checkSyntax} from '../scripts/check-syntax.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-check-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  execFileSync('git', ['init', '--quiet', root]);
  const write = (file, text) => {
    const filename = path.join(root, file);
    fs.mkdirSync(path.dirname(filename), {recursive: true});
    fs.writeFileSync(filename, text);
  };
  return {root, write};
}

test('release check includes new files without staging and excludes ignored runtime data', t => {
  const {root, write} = fixture(t);
  write('.gitignore', 'runtime/\n');
  write('README.md', '# Fixture\n');
  write('AGENTS.md', '# Contributor commands\n');
  const token = 'ghp_' + 'X'.repeat(28);
  write('runtime/access-token', token);
  assert.deepEqual(projectFiles(root), ['.gitignore', 'AGENTS.md', 'README.md']);
  assert.deepEqual(checkRelease(root).errors, []);
  write('docs/unsafe.md', token);
  const errors = checkRelease(root).errors;
  assert.deepEqual(errors, ['docs/unsafe.md: possible personal identifier or credential']);
  assert.ok(!errors.join('\n').includes(token), 'diagnostics must not reveal the detected value');
});

test('release check rejects out-of-scope source files before publication', t => {
  const {root, write} = fixture(t);
  write('README.md', '# Fixture\n');
  write('private-export.txt', 'synthetic');
  assert.deepEqual(checkRelease(root).errors, ['private-export.txt: outside source allowlist']);
});

test('documentation check resolves inline/reference local paths while ignoring examples and external links', t => {
  const {root, write} = fixture(t);
  write('README.md', [
    '[Guide](docs/guide.md?view=1#setup)', '[Root](/docs/guide.md)',
    '[Reference][guide]', '[guide]: <docs/guide.md> "Guide"',
    '[Section](#setup)', '[Site](https://example.com/)',
    '`[Code](not-a-file.md)`', '```md', '[Example](also-not-a-file.md)', '```'
  ].join('\n'));
  write('docs/guide.md', '[Home](../README.md)\n');
  assert.deepEqual(checkDocs(root).errors, []);
  assert.equal(checkDocs(root).checked, 4);
  write('docs/new.md', '[Broken](missing.md)\n[Outside](../../outside.md)\n');
  assert.deepEqual(checkDocs(root).errors, [
    'docs/new.md: missing local link target: missing.md',
    'docs/new.md: local link leaves repository: ../../outside.md'
  ]);
});

test('syntax check inspects new browser and companion files without executing them', t => {
  const {root, write} = fixture(t);
  write('public/example.js', 'throw new Error("must not execute");\n');
  write('editor-owner/example.cjs', 'module.exports = true;\n');
  assert.deepEqual(checkSyntax(root).errors, []);
  write('src/broken.mjs', 'export const value = ;\n');
  assert.deepEqual(checkSyntax(root).errors, ['src/broken.mjs: JavaScript syntax check failed; run node --check on this file for details.']);
});


test('release screenshot exception requires exact reviewed bytes and does not allow other images', t => {
  const {root, write} = fixture(t);
  const preview = fs.readFileSync(new URL('../docs/images/queue-fixture.png', import.meta.url));
  write('docs/images/queue-fixture.png', preview);
  assert.deepEqual(checkRelease(root).errors, []);
  write('docs/images/queue-fixture.png', Buffer.concat([preview, Buffer.from('unreviewed')]));
  assert.ok(checkRelease(root).errors.some(error => error.includes('privacy review required')));
  write('docs/images/personal.png', preview);
  assert.ok(checkRelease(root).errors.includes('docs/images/personal.png: private/generated artifact'));
});
