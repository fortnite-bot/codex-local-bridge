import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  selectNativeResourceEntry,
  validateNativeResourceEntry
} from '../editor-owner/native-resource-entry.cjs';
const root =
  'https://file%2B.vscode-resource.vscode-cdn.net/c%3A/Users/example/.vscode/extensions/openai.chatgpt-26.1201.41126-win32-x64/webview';
const script = (src) => '<script type="module" crossorigin src="' + src + '"></script>';
const html = (scripts) =>
  '<!doctype html><html><head><meta charset="utf-8">' +
  scripts +
  '</head><body><div id="root"></div></body></html>';

test('current four-module HTML selects exact last native entry without assuming a basename', () => {
  const paths = [
    'assets/polyfill.1111.js',
    'assets/registry.2222.js',
    'assets/polyfills.3333.js',
    'assets/348410.770663f5ac.js'
  ];
  const value = selectNativeResourceEntry({
    resourceRoot: root,
    html: html(paths.map((p) => script(root + '/' + p)).join(''))
  });
  assert.equal(value.entry, root + '/' + paths.at(-1));
  assert.equal(value.resourceRoot, root);
  assert.equal(value.moduleCount, 4);
  assert.ok(Object.isFrozen(value));
});

test('trusted future extension root and changed entry hash need no source update', () => {
  const future = root.replace('26.1201.41126', '27.0110.12345'),
    entry = future + '/new-layout/main.abcdef123456.mjs';
  const value = selectNativeResourceEntry({ resourceRoot: future, html: html(script(entry)) });
  assert.equal(value.entry, entry);
  assert.equal(value.moduleCount, 1);
});

test('root matching decodes resource-host and path encoding without rewriting the selected URL', () => {
  const alternate = root.replace('file%2B', 'file+').replace('c%3A', 'c%3a') + '/assets/entry.js';
  const value = validateNativeResourceEntry({ resourceRoot: root + '/', entry: alternate });
  assert.equal(value.entry, alternate);
  assert.equal(value.resourceRoot, root);
});

test('foreign roots, prefix lookalikes, network schemes and relative entries are refused', () => {
  for (const entry of [
    root.replace('file%2B.vscode-resource.vscode-cdn.net', 'evil.example') + '/assets/main.js',
    root.replace('/webview', '/webview-other') + '/main.js',
    root.replace('26.1201.41126', '26.1201.41127') + '/assets/main.js',
    'file:///c:/entry.js',
    'javascript:alert(1)',
    'data:text/javascript,export{}',
    './assets/main.js',
    '//file+.vscode-resource.vscode-cdn.net/main.js'
  ]) {
    assert.throws(
      () => validateNativeResourceEntry({ resourceRoot: root, entry }),
      /native_resource_/
    );
  }
  assert.throws(
    () =>
      validateNativeResourceEntry({
        resourceRoot: 'https://example.test/extension/webview',
        entry: 'https://example.test/extension/webview/main.js'
      }),
    /native_resource_/
  );
});

test('queries, fragments and path normalization tricks cannot escape or change the loaded identity', () => {
  for (const suffix of [
    '/assets/main.js?fresh=1',
    '/assets/main.js#changed',
    '/../other/main.js',
    '/%2e%2e/other/main.js',
    '/%252e%252e/other/main.js',
    '/assets%2fother/main.js',
    '/assets%5cother/main.js',
    '/assets//main.js',
    '/assets/%00main.js'
  ]) {
    assert.throws(
      () => validateNativeResourceEntry({ resourceRoot: root, entry: root + suffix }),
      /native_resource_/
    );
  }
  for (const badRoot of [
    root + '?query=1',
    root + '#fragment',
    root + '/../webview',
    root + '/%2e%2e/webview'
  ])
    assert.throws(
      () =>
        selectNativeResourceEntry({
          resourceRoot: badRoot,
          html: html(script(root + '/assets/main.js'))
        }),
      /native_resource_/
    );
});

test('comments, classic-script strings, raw text and inert templates do not become entries', () => {
  const fake = script(root + '/assets/not-loaded.js');
  const content =
    '<!--' +
    fake +
    '--><script>const text=' +
    JSON.stringify('<script type="module" src="' + root + '/assets/not-loaded.js">') +
    ';</script><textarea>' +
    fake +
    '</textarea><template>' +
    fake +
    '</template>' +
    script(root + '/assets/actual.js');
  const value = selectNativeResourceEntry({ resourceRoot: root, html: html(content) });
  assert.equal(value.entry, root + '/assets/actual.js');
  assert.equal(value.moduleCount, 1);
});

test('duplicate attributes, repeated module URLs and inline modules are ambiguous', () => {
  for (const content of [
    script(root + '/assets/main.js') + script(root + '/assets/main.js'),
    '<script type="module" src="' +
      root +
      '/assets/one.js" SRC="' +
      root +
      '/assets/two.js"></script>',
    '<script type="module">export const value=1;</script>',
    '<script type="module" src="' + root + '/assets/main.js"/>',
    '<template/>' + script(root + '/assets/main.js')
  ])
    assert.throws(
      () => selectNativeResourceEntry({ resourceRoot: root, html: html(content) }),
      /native_resource_/
    );
});

test('active foreign module, base changes and foreign-namespace modules are rejected', () => {
  for (const content of [
    script(root + '/assets/main.js') + script('https://example.test/main.js'),
    '<base href="https://example.test/">' + script(root + '/assets/main.js'),
    '<svg>' + script(root + '/assets/main.js') + '</svg>'
  ])
    assert.throws(
      () => selectNativeResourceEntry({ resourceRoot: root, html: html(content) }),
      /native_resource_/
    );
});

test('quoted attributes containing greater-than text and uppercase module tags parse correctly', () => {
  const content =
    '<SCRIPT data-label="A > B" TYPE = "module" SRC = "' +
    root +
    '/assets/main.js" nonce="synthetic-only"></SCRIPT>';
  assert.equal(
    selectNativeResourceEntry({ resourceRoot: root, html: html(content) }).entry,
    root + '/assets/main.js'
  );
});

test('numeric HTML entities preserve the actual DOM-resolved entry identity', () => {
  const raw = root.replace('https:', 'https&#58;') + '/assets/main.js';
  assert.equal(
    selectNativeResourceEntry({ resourceRoot: root, html: html(script(raw)) }).entry,
    root + '/assets/main.js'
  );
  assert.throws(
    () =>
      selectNativeResourceEntry({
        resourceRoot: root,
        html: html(script(root + '/assets/&sol;main.js'))
      }),
    /native_resource_/
  );
});

test('bounded malformed documents, empty module lists and excessive module counts fail closed', () => {
  for (const content of [
    '',
    html('<script src="' + root + '/assets/classic.js"></script>'),
    '<script type="module" src="' + root + '/assets/main.js">',
    '<!-- ' + script(root + '/assets/main.js'),
    '<script type="module" src="' + root + '/assets/main.js' + 'x'.repeat(32768),
    'x'.repeat(4 * 1024 * 1024 + 1),
    html(Array.from({ length: 33 }, (_, i) => script(root + '/assets/main' + i + '.js')).join(''))
  ])
    assert.throws(
      () => selectNativeResourceEntry({ resourceRoot: root, html: content }),
      /native_resource_/
    );
});

test('validator remains self-contained when serialized into the native renderer', () => {
  const isolated = vm.runInNewContext('(' + validateNativeResourceEntry.toString() + ')', { URL });
  const entry = root + '/assets/current.js';
  assert.equal(isolated({ resourceRoot: root, entry }).entry, entry);
  assert.throws(
    () => isolated({ resourceRoot: root, entry: root + '/../other/current.js' }),
    /native_resource_/
  );
});

test('equivalent encoded/cased Windows resources cannot create ambiguous repeated module entries', () => {
  const first = root + '/assets/main.js';
  const second = root.replace('file%2B', 'file+').replace('c%3A', 'c%3a') + '/assets/MAIN.js';
  assert.throws(
    () =>
      selectNativeResourceEntry({ resourceRoot: root, html: html(script(first) + script(second)) }),
    /native_resource_/
  );
});

test('actual native base plus four relative polyfill/entry modules resolves under trusted root', () => {
  const paths = [
    '883398.12d9a6e686.js',
    '203305.36534d55d5.js',
    '309920.96d9da958d.js',
    '348410.770663f5ac.js'
  ];
  const nativeBase = root.replace('/c%3A/', '/C%3A/') + '/';
  const source =
    '<base href="' + nativeBase + '">' + paths.map((name) => script('./assets/' + name)).join('');
  const selected = selectNativeResourceEntry({ resourceRoot: root, html: html(source) });
  assert.equal(selected.moduleCount, 4);
  assert.equal(selected.entry, new URL('./assets/' + paths.at(-1), nativeBase).href);
  assert.equal(
    selected.identity,
    validateNativeResourceEntry({ resourceRoot: root, entry: root + '/assets/' + paths.at(-1) })
      .identity
  );
  const future = root.replace('26.1201.41126', '27.0210.9876');
  const value = selectNativeResourceEntry({
    resourceRoot: future,
    html: html('<base href="' + future + '/">' + script('./changed/entry.next123.js'))
  });
  assert.equal(value.entry, new URL('./changed/entry.next123.js', future + '/').href);
});

test('relative references are checked before resolution and a base cannot change trusted identity', () => {
  for (const source of [
    '<base href="' + root + '/../webview/">' + script('./assets/main.js'),
    '<base href="' + root + '/subdir/">' + script('./main.js'),
    '<base href="' + root + '/">' + '<base href="' + root + '/">' + script('./assets/main.js'),
    '<base href="' + root + '/">' + script('../webview/assets/main.js'),
    '<base href="' + root + '/">' + script('./assets/%2e%2e/main.js'),
    '<base href="' + root + '/">' + script('./assets%2fother/main.js'),
    '<base href="' + root + '/">' + script('./assets/main.js?fresh=1'),
    '<base href="' + root + '/">' + script('//example.test/main.js'),
    script('./assets/main.js')
  ])
    assert.throws(
      () => selectNativeResourceEntry({ resourceRoot: root, html: html(source) }),
      /native_resource_/
    );
});

test('classic helper exposes only the renderer validation function without CommonJS', () => {
  const window = {};
  vm.runInNewContext(
    readFileSync(new URL('../editor-owner/native-resource-entry.cjs', import.meta.url), 'utf8'),
    { window, URL }
  );
  const property = Object.getOwnPropertyDescriptor(
    window,
    '__codexPhoneControlValidateNativeResource_v1'
  );
  assert.equal(typeof property.value, 'function');
  assert.equal(property.enumerable, false);
  assert.equal(property.writable, false);
  assert.equal(
    property.value({ resourceRoot: root, entry: root + '/assets/main.js' }).entry,
    root + '/assets/main.js'
  );
});
