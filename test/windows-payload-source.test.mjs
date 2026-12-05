import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {copyPayloadSource} from '../scripts/build-windows-payload.mjs';

test('Windows payload assembly excludes ignored private files even in selected source directories',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'bridge-windows-source-'));
  t.after(async()=>{
    const root=await fs.realpath(directory),parent=await fs.realpath(os.tmpdir());
    if(path.dirname(root)!==parent||!path.basename(root).startsWith('bridge-windows-source-'))throw Error('Unexpected fixture root');
    await fs.rm(root,{recursive:true,force:true});
  });
  const source=path.join(directory,'source é'),out=path.join(directory,'bundle é');
  await fs.mkdir(path.join(source,'src/runtime'),{recursive:true});
  await fs.mkdir(path.join(source,'docs'));
  await fs.writeFile(path.join(source,'src/app.mjs'),'export const synthetic=true;');
  await fs.writeFile(path.join(source,'docs/guide.md'),'Synthetic guide');
  await fs.writeFile(path.join(source,'src/runtime/access-token'),'synthetic-private-exclusion-sentinel');
  await fs.writeFile(path.join(source,'docs/private.log'),'synthetic-private-exclusion-sentinel');
  await fs.writeFile(path.join(source,'AGENTS.md'),'Contributor instructions');
  await copyPayloadSource(source,out,['src/app.mjs','docs/guide.md','AGENTS.md']);
  assert.deepEqual(await fs.readdir(path.join(out,'src')),['app.mjs']);
  assert.deepEqual(await fs.readdir(path.join(out,'docs')),['guide.md']);
  assert.equal(await fs.readFile(path.join(out,'src/app.mjs'),'utf8'),'export const synthetic=true;');
  await assert.rejects(copyPayloadSource(source,out,['src/../docs/private.log']),/Unsafe tracked payload path/);
  const foreign=path.join(directory,'foreign');await fs.mkdir(foreign);await fs.writeFile(path.join(foreign,'secret.mjs'),'synthetic-private-exclusion-sentinel');
  await fs.symlink(foreign,path.join(source,'src/foreign'),process.platform==='win32'?'junction':'dir');
  await assert.rejects(copyPayloadSource(source,out,['src/foreign/secret.mjs']),/outside the repository/);
});
