import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeReview} from '../public/native-review.js';

const paused = {id:'paused',status:'failed',error:{codexErrorInfo:'misalignmentPolicyViolation'}};
test('native review is identified only from the latest explicit safety failure', () => {
  assert.deepEqual(nativeReview([paused]), {turnId:'paused',kind:'native-safety-review'});
  assert.equal(nativeReview([{id:'new',status:'inProgress'},paused]), null);
  assert.equal(nativeReview([{id:'new',status:'completed'},paused]), null);
  assert.equal(nativeReview([{...paused,status:'interrupted'}]), null);
  assert.equal(nativeReview([{...paused,error:{codexErrorInfo:'other',message:'misalignmentPolicyViolation'}}]), null);
  assert.equal(nativeReview([]), null);
  assert.equal(nativeReview(undefined), null);
});
