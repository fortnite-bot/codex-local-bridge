import test from 'node:test';
import assert from 'node:assert/strict';
import { usageWindows } from '../src/usage.mjs';

test('usage uses the per-limit view once and returns only display fields', () => {
  const primary = {usedPercent: 0, windowDurationMins: 300, resetsAt: 1800000000};
  const bucket = {limitId:'codex', primary, secondary:{usedPercent:100, windowDurationMins:10080}, credits:{id:'private'}};
  const {windows} = usageWindows({rateLimits:bucket, rateLimitsByLimitId:{codex:bucket, extra:{limitName:'Other', primary:{usedPercent:50}}}});
  assert.deepEqual(windows, [
    {label:'Codex', period:'primary', remainingPercent:100, minutes:300, resetsAt:1800000000},
    {label:'Codex', period:'secondary', remainingPercent:0, minutes:10080, resetsAt:null},
    {label:'Other', period:'primary', remainingPercent:50, minutes:null, resetsAt:null}
  ]);
});

test('legacy, empty and invalid usage data have distinct results', () => {
  assert.equal(usageWindows({rateLimits:{primary:{usedPercent:25}}}).windows[0].remainingPercent, 75);
  for (const usedPercent of [null, undefined, '0', Infinity, -1, 200]) {
    assert.deepEqual(usageWindows({rateLimits:{primary:{usedPercent}}}), {windows:[]});
  }
  assert.deepEqual(usageWindows({}), {windows:[]});
});
