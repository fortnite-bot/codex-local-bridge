import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pruneWebBuilds, createBuildLease } from '../src/web-build-retention.mjs';

const day = 86400000;
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-web-retention-'));
  t.after(() => {
    const resolved = fs.realpathSync(root);
    assert.equal(path.dirname(resolved), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(resolved).startsWith('bridge-web-retention-'));
    fs.rmSync(resolved, { recursive: true });
  });
  const build = (number, age) => {
    const id = number.toString(16).padStart(20, '0'),
      target = path.join(root, id);
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, 'app.js'), 'synthetic');
    fs.utimesSync(target, (100 * day - age) / 1000, (100 * day - age) / 1000);
    return { id, target };
  };
  return { root, build };
}
test('retention preserves current, recent and requested generations, never adjacent uploads', (t) => {
  const { root, build } = fixture(t),
    active = build(1, 80 * day),
    recent = build(2, day),
    prior = build(3, 2 * day),
    leased = build(4, 60 * day),
    expired = build(5, 65 * day);
  const upload = path.join(root, 'uploads');
  fs.mkdirSync(upload);
  fs.writeFileSync(path.join(upload, 'image'), 'pending image');
  let now = 100 * day;
  const renew = createBuildLease(root, { now: () => now });
  renew(leased.id);
  const first = fs.statSync(leased.target).mtimeMs;
  now += 1000;
  renew(leased.id);
  assert.equal(fs.statSync(leased.target).mtimeMs, first);
  assert.deepEqual(pruneWebBuilds(root, active.id, ['app.js'], { now }), {
    removed: 1,
    incomplete: false
  });
  for (const row of [active, recent, prior, leased]) assert.ok(fs.existsSync(row.target));
  assert.equal(fs.existsSync(expired.target), false);
  assert.equal(fs.readFileSync(path.join(upload, 'image'), 'utf8'), 'pending image');
});
test('unknown content, symlink entries and bounded incomplete scans retain their files', (t) => {
  const { root, build } = fixture(t),
    active = build(1, 0),
    prior = build(2, day),
    unknown = build(3, 60 * day),
    nested = build(4, 60 * day);
  fs.writeFileSync(path.join(unknown.target, 'private.txt'), 'retain');
  fs.mkdirSync(path.join(nested.target, 'app.js.directory'));
  const outside = path.join(root, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'app.js'), 'linked image');
  fs.symlinkSync(
    outside,
    path.join(root, '00000000000000000006'),
    process.platform === 'win32' ? 'junction' : 'dir'
  );
  for (const row of [unknown, nested])
    fs.utimesSync(row.target, (40 * day) / 1000, (40 * day) / 1000);
  assert.deepEqual(pruneWebBuilds(root, active.id, ['app.js'], { now: 100 * day, limit: 1 }), {
    removed: 0,
    incomplete: true
  });
  assert.deepEqual(pruneWebBuilds(root, active.id, ['app.js'], { now: 100 * day }), {
    removed: 0,
    incomplete: false
  });
  assert.equal(fs.readFileSync(path.join(unknown.target, 'private.txt'), 'utf8'), 'retain');
  assert.equal(fs.readFileSync(path.join(outside, 'app.js'), 'utf8'), 'linked image');
  assert.ok(fs.existsSync(prior.target));
});
