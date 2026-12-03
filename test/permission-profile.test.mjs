import test from 'node:test';import assert from 'node:assert/strict';
import {reviewPermissions} from '../public/permission-profile.js';
test('permission review preserves current native path, glob and special entries without expanding access',()=>{
  const fileSystem={read:['/read'],write:null,entries:[{path:{type:'path',path:'/exact'},access:'read'},{path:{type:'glob_pattern',pattern:'/logs/*.txt'},access:'write'},{path:{type:'special',value:{kind:'project_roots',subpath:null}},access:'deny'}]};
  const result=reviewPermissions({network:null,fileSystem});assert.equal(result.supported,true);assert.deepEqual(result.grant,{fileSystem});
  assert.match(result.text,/Read: \/read/);assert.match(result.text,/write: \/logs\/\*\.txt/);assert.match(result.text,/project_roots/);
});
test('unknown or malformed permission fields never produce a grantable review',()=>{
  for(const profile of [null,{},[],{network:{enabled:'yes'}},{network:{enabled:true,extra:true}},{fileSystem:{write:'*'}},{fileSystem:{entries:[{path:{type:'future',all:true},access:'write'}]}},{fileSystem:{read:['/ok'],futureAccess:true}}])assert.equal(reviewPermissions(profile).supported,false);
});
