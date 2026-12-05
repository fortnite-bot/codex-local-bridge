import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {buildRelease} from '../scripts/build-release.mjs';
import {contract,verifyContracts} from '../scripts/check-upstream.mjs';

test('upstream checks reject missing methods, removed fields and new mandatory fields',()=>{
  const client={oneOf:[],definitions:{}};
  for(const [method,fields]of Object.entries(contract)){const key=method.replaceAll('/','_');client.oneOf.push({properties:{method:{enum:[method]},params:{$ref:'#/definitions/'+key}}});client.definitions[key]={properties:Object.fromEntries(fields.map(f=>[f,{}])),required:fields};}
  const schema=names=>({oneOf:names.map(name=>({properties:{method:{enum:[name]}}}))});
  const server=schema(['item/commandExecution/requestApproval','item/fileChange/requestApproval','item/tool/requestUserInput','item/permissions/requestApproval']);
  const notifications=schema(['thread/queue/changed','turn/started','turn/completed','item/started','item/completed']);
  assert.equal(verifyContracts(client,server,notifications).length,Object.keys(contract).length);
  for(const mutate of [s=>s.oneOf.shift(),s=>delete s.definitions.turn_steer.properties.expectedTurnId,s=>s.definitions.turn_start.required.push('newMandatory')]){const changed=structuredClone(client);mutate(changed);assert.throws(()=>verifyContracts(changed,server,notifications),/contract changed/);}
  assert.throws(()=>verifyContracts(client,{oneOf:[]},notifications),/approval contract missing/);
  assert.throws(()=>verifyContracts(client,server,{oneOf:[]}),/notification contract missing/);
});

test('release artifacts are reproducible, versioned and exclude ignored private state',async t=>{
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'bridge-release-contract-')),root=path.join(base,'source');await fs.mkdir(root);
  t.after(async()=>{const actual=await fs.realpath(base);if(path.dirname(actual)!==await fs.realpath(os.tmpdir())||!path.basename(actual).startsWith('bridge-release-contract-'))throw Error('Unexpected release fixture');await fs.rm(actual,{recursive:true,force:true});});
  for(const folder of ['docs','editor-owner','runtime'])await fs.mkdir(path.join(root,folder));
  await fs.writeFile(path.join(root,'.gitignore'),'runtime/\n');await fs.writeFile(path.join(root,'runtime/access-token'),'synthetic_private_sentinel');
  await fs.writeFile(path.join(root,'package.json'),JSON.stringify({name:'fixture',version:'0.2.0-alpha.1',engines:{node:'>=22.13'}}));
  await fs.writeFile(path.join(root,'docs/CHANGELOG.md'),'# Changes\r\n\r\n## 0.2.0-alpha.1\r\n\r\nFixture release notes.\r\n');
  await fs.writeFile(path.join(root,'docs/compatibility-targets.json'),'{}');
  for(const name of ['package.json','controls-package.json'])await fs.writeFile(path.join(root,'editor-owner',name),JSON.stringify({version:'1.0.0'}));
  const git=(...args)=>execFileSync('git',args,{cwd:root,stdio:'pipe'});git('init','--quiet');git('add','.');git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--quiet','-m','Fixture');
  await assert.rejects(buildRelease({root,out:path.join(base,'wrong'),tag:'v9.0.0'}),/tag must match/);
  let a,b;const timezone=process.env.TZ;
  try{process.env.TZ='UTC0';a=await buildRelease({root,out:path.join(base,'a'),tag:'v0.2.0-alpha.1'});process.env.TZ='HST10';b=await buildRelease({root,out:path.join(base,'b'),tag:'v0.2.0-alpha.1'});}
  finally{if(timezone===undefined)delete process.env.TZ;else process.env.TZ=timezone;}
  assert.deepEqual(a,b);
  const archive=await fs.readFile(path.join(base,'a',a.archive.name));assert.equal(crypto.createHash('sha256').update(archive).digest('hex'),a.archive.sha256);
  assert.equal(archive.includes(Buffer.from('runtime/access-token')),false);assert.equal(archive.includes(Buffer.from('synthetic_private_sentinel')),false);
  assert.equal(await fs.readFile(path.join(base,'a/SHA256SUMS'),'utf8'),await fs.readFile(path.join(base,'b/SHA256SUMS'),'utf8'));
  await assert.rejects(buildRelease({root,out:path.join(base,'a'),tag:'v0.2.0-alpha.1'}),/EEXIST/);
  assert.equal(await fs.readFile(path.join(base,'a/release-notes.md'),'utf8'),'Fixture release notes.\n');
  for(const [suffix,notes,error]of [['prefix','# Changes\r\n\r\n## 0.2.0-alpha.10\r\nWrong release.\r\n',/missing/],['empty','# Changes\r\n\r\n## 0.2.0-alpha.1\r\n\r\n',/empty/]]){
    await fs.writeFile(path.join(root,'docs/CHANGELOG.md'),notes);git('add','.');git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--quiet','-m','Fixture '+suffix);
    await assert.rejects(buildRelease({root,out:path.join(base,suffix),tag:'v0.2.0-alpha.1'}),error);
  }
  await fs.writeFile(path.join(root,'README.md'),'Uncommitted source');await assert.rejects(buildRelease({root,out:path.join(base,'dirty'),tag:'v0.2.0-alpha.1'}),/clean committed/);
});
