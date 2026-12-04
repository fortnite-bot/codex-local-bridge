import test from 'node:test';
import assert from 'node:assert/strict';
import {creditsResetTime,scheduleMaximum,localScheduleValue} from '../public/schedule-time.js';

test('reset shortcut selects the next valid reset or waits for all exhausted limits',()=>{
  const windows=[{resetsAt:200,remainingPercent:50},{resetsAt:300,remainingPercent:80}];
  assert.equal(creditsResetTime(windows,100000),260000);
  assert.equal(creditsResetTime(windows.map(w=>({...w,remainingPercent:0})),100000),360000);
  assert.equal(creditsResetTime([{resetsAt:null},{resetsAt:50}],100000),null);
});
test('browser calendar bounds match month-end clamping and retain local wall time',()=>{
  assert.equal(scheduleMaximum(new Date('2027-01-31T11:00:23Z'),'Europe/Amsterdam'),'2027-02-28T12:00:23');
  assert.equal(scheduleMaximum(new Date('2027-12-31T11:00:00Z'),'Europe/Amsterdam'),'2028-01-31T12:00:00');
  assert.equal(localScheduleValue(new Date(260000),'UTC'),'1970-01-01T00:04:20');
});
