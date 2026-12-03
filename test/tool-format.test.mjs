import test from 'node:test';
import assert from 'node:assert/strict';
import {ToolInvocations} from '../src/tool-invocations.mjs';
import {describeOutput} from '../public/tool-format.js';

test('shell wrapper aliases and bound helper arguments resolve without executing source',()=>{
  const parser=new ToolInvocations();
  parser.inspect('store("run",'+JSON.stringify('async (cmd)=>tools.exec_command({cmd})')+')');
  parser.inspect('store("python",'+JSON.stringify('async (source)=>eval(load("run"))("python -c "+source)')+')');
  assert.deepEqual(parser.inspect('text(await eval(load("python"))("print(123)"))'),['python -c print(123)']);
  assert.deepEqual(parser.inspect('const run=eval(load("run"));await Promise.allSettled(["first command","second command"].map(cmd=>run(cmd)))'),['first command','second command']);
  assert.doesNotThrow(()=>parser.inspect('throw Error("This public tool source must never execute")'));
});
test('empty tool wrappers are hidden and actual shell JSON output is preserved',()=>{
  assert.equal(describeOutput([{},{}]).output,'');
  assert.equal(describeOutput([{type:'input_text',text:'{}'},{type:'input_text',text:'{}'}]).output,'');
  assert.equal(describeOutput({chunk_id:'shell',exit_code:0,output:'{}\n{}'}).output,'{}\n{}');
});
