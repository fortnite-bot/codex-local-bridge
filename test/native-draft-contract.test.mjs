import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { inspectNativeDraftContract } from '../scripts/check-native-drafts.mjs';
const source =
  'class SyntheticStore { async updatePersistedAtomValue(key,value,recordUpdate){return {key,value,recordUpdate};} enqueueUpdate(key,callback){return callback();} }';
const sha = (value) => crypto.createHash('sha256').update(value).digest('hex');
const target = {
  version: '1.2.3',
  extensionMainSha256: sha(source),
  methods: {
    updatePersistedAtomValue: sha(
      'async updatePersistedAtomValue(key,value,recordUpdate){return {key,value,recordUpdate};}'
    ),
    enqueueUpdate: sha('enqueueUpdate(key,callback){return callback();}')
  },
  missingGuarantees: ['Synthetic missing composer acknowledgement']
};
test('matching static persisted-CAS evidence never authorizes a live composer write', () => {
  const view = inspectNativeDraftContract({ version: '1.2.3', source }, target);
  assert.equal(view.artifactMatches, true);
  assert.equal(view.methodsMatch, true);
  assert.equal(view.persistedEntryCasObserved, true);
  assert.equal(view.writeEnabled, false);
  assert.equal(view.reason, 'live_composer_revision_unavailable');
});
test('unknown version, changed artifact and changed native methods fail closed', () => {
  for (const input of [
    { version: '1.2.4', source },
    { version: '1.2.3', source: source + ' ' },
    { version: '1.2.3', source: source.replace('return callback();', 'return null;') }
  ]) {
    const view = inspectNativeDraftContract(input, target);
    assert.equal(view.persistedEntryCasObserved, false);
    assert.equal(view.writeEnabled, false);
  }
});
