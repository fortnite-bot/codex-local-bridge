import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { WindowsInstallPort } from '../src/windows-install-port.mjs';
const base=path.join(os.tmpdir(),'bridge-process-port-synthetic');
const record={pid:12345,node:path.join(base,'node.exe'),script:path.join(base,'server.mjs'),creation:'2025-01-02T03:04:05.1234567Z'};
function port(reply,onCall=()=>{}){return new WindowsInstallPort({scripts:path.join(base,'scripts'),executeFile:async()=>{onCall();return {stdout:JSON.stringify(reply)};}});}

test('verified changed creation time ends only the recorded identity while the reused PID remains alive',async()=>{
 const result=await port({alive:true,owned:false,creation:'2025-01-02T03:04:06.1234567Z',recordEnded:true}).inspect(record,{id:'synthetic'});assert.equal(result.alive,false);assert.equal(result.pidAlive,true);assert.equal(result.owned,false);assert.equal(result.recordEnded,true);
});
test('an unverified image/identity remains live and uncertain rather than being replaced',async()=>{
 const result=await port({alive:true,owned:false,creation:record.creation,recordEnded:false}).inspect(record,{id:'synthetic'});assert.equal(result.alive,true);assert.equal(result.pidAlive,true);assert.equal(result.owned,false);
});
test('malformed creation records, missing scripts and invalid PIDs never authorize a process inspection or replacement',async()=>{
 let calls=0;const api=port({alive:true,owned:false,recordEnded:true},()=>calls++);
 for(const damaged of [{...record,pid:0},{...record,creation:'damaged'},{...record,creation:'2025-02-30T03:04:05.1234567Z'},{...record,creation:'2025-01-02T03:04:05.123Z'},{...record,node:'relative.exe'},{...record,script:'relative.mjs'},null])assert.deepEqual(await api.inspect(damaged,{id:'synthetic'}),{alive:true,owned:false});assert.equal(calls,0);
});
