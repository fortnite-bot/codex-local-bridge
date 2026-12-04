import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {EventEmitter} from 'node:events';
import {BridgeService} from '../src/service.mjs';
import {RUNTIME} from '../src/config.mjs';
import {configureUploadStorage} from '../src/uploads.mjs';
import {StorageCipher,writeProtectedFile,isProtected} from '../src/protected-storage.mjs';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==','base64');
test('historical local-image and image-view items decrypt only canonical Bridge uploads on the server',async t=>{
 const cipher=new StorageCipher(crypto.randomBytes(32)),uploads=path.join(RUNTIME,'uploads'),id=crypto.randomUUID(),file=path.join(uploads,id),temp=await fs.mkdtemp(path.join(os.tmpdir(),'bridge-protected-media-'));
 const service=new BridgeService(new EventEmitter(),{workspaces:[]});configureUploadStorage(cipher);await fs.mkdir(uploads,{recursive:true});
 t.after(async()=>{service.dispose();configureUploadStorage(undefined);if(await fs.realpath(path.dirname(file))!==await fs.realpath(uploads))throw Error('Unexpected image fixture path.');await fs.unlink(file);try{await fs.rmdir(uploads);}catch(error){if(error.code!=='ENOTEMPTY')throw error;}const actual=await fs.realpath(temp);if(path.dirname(actual)!==await fs.realpath(os.tmpdir())||!path.basename(actual).startsWith('bridge-protected-media-'))throw Error('Unexpected media fixture.');await fs.rm(actual,{recursive:true});});
 writeProtectedFile(file,png,cipher);assert.ok(isProtected(await fs.readFile(file)));
 service.mediaItems.set('fixture/old_photo',{type:'userMessage',content:[{type:'localImage',path:file}]});service.mediaItems.set('fixture/old_view',{type:'imageView',path:file});
 for(const row of ['old_photo','old_view']){const result=await service.image('fixture',row,0);assert.equal(result.mime,'image/png');assert.deepEqual(result.bytes,png);}
 const external=path.join(temp,id);writeProtectedFile(external,png,cipher);service.mediaItems.set('fixture/foreign',{type:'imageView',path:external});await assert.rejects(service.image('fixture','foreign',0),error=>error.status===415);
 await fs.writeFile(external,png);assert.deepEqual((await service.image('fixture','foreign',0)).bytes,png);
 service.mediaItems.set('fixture/inline',{type:'userMessage',content:[{type:'image',url:'data:image/png;base64,'+png.toString('base64')}]});assert.deepEqual((await service.image('fixture','inline',0)).bytes,png);
 const altered=await fs.readFile(file);altered[altered.length-1]^=1;await fs.writeFile(file,altered);await assert.rejects(service.image('fixture','old_photo',0),error=>error.status===404);
});
