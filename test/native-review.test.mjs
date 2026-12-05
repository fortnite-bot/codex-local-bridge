import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeReview} from '../public/native-review.js';

const paused = {id:'paused',status:'failed',error:{codexErrorInfo:'misalignmentPolicyViolation',misalignment:{detailedExplanation:'Synthetic findings',steer:{message:'Native continuation'}}}};
test('native review is identified only from the latest explicit safety failure', () => {
  assert.deepEqual(nativeReview([paused]), {turnId:'paused',kind:'native-safety-review',explanation:'Synthetic findings'});
  assert.equal(nativeReview([{...paused,error:{...paused.error,misalignment:{...paused.error.misalignment,detailedExplanation:'Actual findings'}}}]).explanation, 'Actual findings');
  assert.equal(nativeReview([{id:'new',status:'inProgress'},paused]), null);
  assert.equal(nativeReview([{id:'new',status:'completed'},paused]), null);
  assert.equal(nativeReview([{...paused,status:'interrupted'}]), null);
  assert.equal(nativeReview([{...paused,error:{codexErrorInfo:'other',message:'misalignmentPolicyViolation'}}]), null);
  assert.equal(nativeReview([]), null);
  assert.equal(nativeReview(undefined), null);
});

test('terminal safety failures never advertise an actionable same-chat review', () => {
  for(const misalignment of [undefined,{}, {detailedExplanation:'Ended findings'}, {detailedExplanation:'Ended findings',steer:{}}, {detailedExplanation:'Ended findings',steer:{message:'  '}}, {detailedExplanation:'Ended findings',steer:{message:3}}, {detailedExplanation:' ',steer:{message:'Native context'}}]) {
    assert.equal(nativeReview([{id:'ended',status:'failed',error:{codexErrorInfo:'misalignmentPolicyViolation',misalignment}}]),null);
  }
});

test('matching native paused proof retains Review when saved history omits misalignment details',()=>{
  const partial={id:'partial',status:'failed',error:{codexErrorInfo:'misalignmentPolicyViolation'}};
  assert.equal(nativeReview([partial]),null);
  assert.equal(nativeReview([partial],false),null);
  assert.equal(nativeReview([partial],true)?.turnId,'partial');
});
