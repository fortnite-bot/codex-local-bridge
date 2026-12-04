import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import crypto from 'node:crypto';
import {nativeImages,imageLimit} from '../src/uploads.mjs';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==','base64');
async function fixture(t){
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'bridge-native-image-'));
 t.after(async()=>{const actual=await fs.realpath(directory),base=await fs.realpath(os.tmpdir());if(path.dirname(actual)!==base||!path.basename(actual).startsWith('bridge-native-image-'))throw Error('Unexpected image fixture path');await fs.rm(actual,{recursive:true,force:true});});
 return {directory,id:crypto.randomUUID()};
}

test('native image handoff loads exact bytes by upload ID and accepts an empty list without a directory',async t=>{
 const f=await fixture(t);await fs.writeFile(path.join(f.directory,f.id),png);const [image]=await nativeImages([f.id],f);assert.equal(image.id,f.id);assert.equal(image.src,'data:image/png;base64,'+png.toString('base64'));assert.deepEqual(await nativeImages([],{directory:path.join(f.directory,'absent')}),[]);
});

test('native image handoff rejects arbitrary paths, duplicates and more than four IDs',async t=>{
 const f=await fixture(t);for(const ids of [[f.id,f.id],['../'+f.id],[path.join(f.directory,f.id)],['https://fixture.invalid/photo'],Array.from({length:5},()=>crypto.randomUUID()),{}])await assert.rejects(nativeImages(ids,f),error=>error.status===400);
});

test('native image handoff rejects missing, non-image, directory and oversized uploads',async t=>{
 const f=await fixture(t),file=path.join(f.directory,f.id);await assert.rejects(nativeImages([f.id],f),error=>error.status===404);await fs.mkdir(file);await assert.rejects(nativeImages([f.id],f),error=>error.status===400);await fs.rmdir(file);await fs.writeFile(file,'not an image');await assert.rejects(nativeImages([f.id],f),error=>error.status===415);const handle=await fs.open(file,'w');try{await handle.truncate(imageLimit+1);}finally{await handle.close();}await assert.rejects(nativeImages([f.id],f),error=>error.status===413);
});

test('native image handoff refuses an upload symlink outside its real upload root',async t=>{
 const f=await fixture(t),outside=await fixture(t),target=path.join(outside.directory,outside.id);await fs.writeFile(target,png);
 try{await fs.symlink(target,path.join(f.directory,f.id),'file');}catch(error){if(process.platform==='win32'&&['EPERM','EACCES'].includes(error.code)){t.skip('Windows does not grant this test process file-symlink creation.');return;}throw error;}
 await assert.rejects(nativeImages([f.id],f),error=>error.status===400);
});
