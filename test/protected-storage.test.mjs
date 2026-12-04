import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import syncFs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {BinaryReader} from '@bufbuild/protobuf/wire';
import {StorageCipher,loadStorageCipher,isProtected,isProtectedJournal,readProtectedFile,writeProtectedFile,recoverStorageCipher,installRecoveredKey,windowsProtect} from '../src/protected-storage.mjs';
import {openPromptStorage} from '../src/prompt-storage.mjs';
import {ScheduleStore} from '../src/schedule-integrity.mjs';
import {Journal} from '../src/journal.mjs';
import {readReceiptFile} from '../src/receipt-store.mjs';
import {createStateBackup,verifyStateBackup,restoreStateBackup} from '../src/state-backup.mjs';
import {readUploadedImage} from '../src/uploads.mjs';
import {protectDiagnostics} from '../src/diagnostic-storage.mjs';
import {appendProtectedLog,readProtectedLog} from '../src/protected-logging.mjs';

const secret='PRIVATE_PROMPT_SENTINEL_c4921b33_Unicode_\u2603_Keep_exact';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==','base64');
test('historical diagnostics and new private logs remain readable only through server storage access',async t=>{
 const f=await fixture(t);for(const name of ['old-report.json','old-helper.mjs','schedules.interrupted.tmp','web.log'])await fs.writeFile(path.join(f.root,name),secret);
 await fs.writeFile(path.join(f.root,'config.json'),'{}');protectDiagnostics(f.root,f.cipher);
 for(const name of ['old-report.json','old-helper.mjs','schedules.interrupted.tmp']){assert.equal((await fs.readFile(path.join(f.root,name))).includes(Buffer.from(secret)),false);assert.equal(readProtectedFile(path.join(f.root,name),f.cipher).toString(),secret);}
 assert.equal((await fs.readFile(path.join(f.root,'web.log'))).length,0);const archive=(await fs.readdir(f.root)).find(name=>name.startsWith('web.log.')&&name.endsWith('.cbe'));assert.equal(readProtectedFile(path.join(f.root,archive),f.cipher).toString(),secret);
 const log=path.join(f.root,'server-private.cblog');appendProtectedLog(log,secret,f.cipher);appendProtectedLog(log,' second',f.cipher);assert.equal((await fs.readFile(log)).includes(Buffer.from(secret)),false);assert.equal(readProtectedLog(log,f.cipher).toString(),secret+' second');
 assert.equal((await fs.readFile(path.join(f.root,'config.json'),'utf8')),'{}');
});
test('Windows DPAPI wraps the key without putting a raw key on disk or in a command argument',{skip:process.platform!=='win32'},()=>{const key=crypto.randomBytes(32),wrapped=windowsProtect(key);assert.equal(wrapped.includes(key),false);assert.deepEqual(windowsProtect(wrapped,{decrypt:true}),key);});
test('password recovery authenticates the original key, rejects corruption and cannot install a foreign key',async t=>{
 const f=await fixture(t),passphrase='fixture recovery passphrase 48295',bundle=f.cipher.recovery(passphrase),recovered=recoverStorageCipher(bundle,passphrase);
 assert.deepEqual(recovered.keyId,f.cipher.keyId);assert.equal(bundle.includes(Buffer.from(passphrase)),false);
 assert.throws(()=>recoverStorageCipher(bundle,'incorrect recovery passphrase'),/authentication/);
 const damaged=Buffer.from(bundle);damaged[damaged.length-1]^=1;assert.throws(()=>recoverStorageCipher(damaged,passphrase),/authentication/);
 await fs.writeFile(path.join(f.root,'storage-policy.json'),JSON.stringify({keyId:f.cipher.keyId.toString('hex')}));
 const before=await fs.readFile(path.join(f.root,'storage-key.dpapi'));
 assert.throws(()=>installRecoveredKey(f.root,new StorageCipher(crypto.randomBytes(32)),{protect:f.protect}),/does not match/);assert.deepEqual(await fs.readFile(path.join(f.root,'storage-key.dpapi')),before);
 installRecoveredKey(f.root,recovered,{protect:f.protect});assert.deepEqual(loadStorageCipher(f.root,{protect:f.protect}).keyId,f.cipher.keyId);
});
async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'bridge-protected-'));
 t.after(async()=>{const actual=await fs.realpath(root);if(path.dirname(actual)!==await fs.realpath(os.tmpdir())||!path.basename(actual).startsWith('bridge-protected-'))throw Error('Unexpected storage fixture');await fs.rm(actual,{recursive:true,force:true});});
 const wrapper=new StorageCipher(crypto.randomBytes(32));
 const protect=(bytes,{decrypt=false}={})=>decrypt?wrapper.open(bytes,'fixture-only-key-wrap'):wrapper.seal(bytes,'fixture-only-key-wrap');
 const cipher=loadStorageCipher(root,{create:true,protect});
 return{root,cipher,protect};
}
test('encrypted records are binary protobuf with authenticated file purpose and no plaintext copy',()=>{
 const key=crypto.randomBytes(32),cipher=new StorageCipher(key),plain=Buffer.from(secret),a=cipher.seal(plain,'schedules'),b=cipher.seal(plain,'schedules');
 assert.ok(isProtected(a));assert.equal(a.includes(plain),false);assert.equal(a.equals(b),false);assert.deepEqual(cipher.open(a,'schedules'),plain);
 const reader=new BinaryReader(a.subarray(8)),seen=[];while(reader.pos<reader.len){const [field,type]=reader.tag();seen.push(field);if(field===1)assert.equal(reader.uint32(),1);else if(field===3)assert.equal(reader.string(),'schedules');else assert.ok(reader.bytes() instanceof Uint8Array);assert.equal(type,field===1?0:2);}assert.deepEqual(seen,[1,2,3,4,5,6]);
 assert.throws(()=>cipher.open(a,'receipts'),/authentication/);assert.throws(()=>new StorageCipher(crypto.randomBytes(32)).open(a,'schedules'),/authentication/);
 for(const offset of [8,12,a.length-1]){const changed=Buffer.from(a);changed[offset]^=1;assert.throws(()=>cipher.open(changed,'schedules'),/authentication/);}
 assert.throws(()=>cipher.open(a.subarray(0,a.length-1),'schedules'),/authentication/);
});
test('diagnostic-only installations cannot replace a missing original encryption key',async t=>{
 const f=await fixture(t);writeProtectedFile(path.join(f.root,'old-report.json'),Buffer.from(secret),f.cipher);await fs.unlink(path.join(f.root,'storage-key.dpapi'));assert.throws(()=>loadStorageCipher(f.root,{create:true,protect:f.protect}),/original storage key is missing/);await assert.rejects(fs.access(path.join(f.root,'storage-key.dpapi')));
});
test('diagnostic-only recovery rejects foreign keys before replacing a readable or foreign-profile wrapper',async t=>{
 const f=await fixture(t),file=path.join(f.root,'old-report.json'),key=path.join(f.root,'storage-key.dpapi'),foreign=new StorageCipher(crypto.randomBytes(32));
 writeProtectedFile(file,Buffer.from(secret),f.cipher);const before=await fs.readFile(key);
 assert.throws(()=>installRecoveredKey(f.root,foreign,{protect:f.protect}),/does not match/);assert.deepEqual(await fs.readFile(key),before);
 const newWrapper=new StorageCipher(crypto.randomBytes(32)),protect=(bytes,{decrypt=false}={})=>decrypt?newWrapper.open(bytes,'fixture-only-key-wrap'):newWrapper.seal(bytes,'fixture-only-key-wrap');
 assert.throws(()=>installRecoveredKey(f.root,foreign,{protect}),/authentication/);assert.deepEqual(await fs.readFile(key),before);
 installRecoveredKey(f.root,f.cipher,{protect});assert.deepEqual(loadStorageCipher(f.root,{protect}).keyId,f.cipher.keyId);assert.equal(readProtectedFile(file,loadStorageCipher(f.root,{protect})).toString(),secret);
});
test('log-only recovery verifies encrypted records and refuses an unauthenticated empty store',async t=>{
 const f=await fixture(t),key=path.join(f.root,'storage-key.dpapi'),log=path.join(f.root,'server-private.cblog');appendProtectedLog(log,secret,f.cipher);await fs.unlink(key);
 assert.throws(()=>installRecoveredKey(f.root,new StorageCipher(crypto.randomBytes(32)),{protect:f.protect}),/authentication/);await assert.rejects(fs.access(key));
 installRecoveredKey(f.root,f.cipher,{protect:f.protect});assert.equal(readProtectedLog(log,loadStorageCipher(f.root,{protect:f.protect})).toString(),secret);
 await fs.unlink(key);await fs.writeFile(log,'CBLOG001');assert.throws(()=>installRecoveredKey(f.root,f.cipher,{protect:f.protect}),/cannot be authenticated/);await assert.rejects(fs.access(key));
});
test('receipt-only and upload-only stores authenticate their original recovery key without a wrapper or policy',async t=>{
 const receipts=await fixture(t),receiptKey=path.join(receipts.root,'storage-key.dpapi'),receiptFile=path.join(receipts.root,'receipts.jsonl');
 const journal=new Journal(receiptFile,{cipher:receipts.cipher,autoCompact:false});await journal.run('receipt_only_fixture_1','send:fixture',{},async()=>({privateResult:secret}));await fs.unlink(receiptKey);
 assert.throws(()=>installRecoveredKey(receipts.root,new StorageCipher(crypto.randomBytes(32)),{protect:receipts.protect}),/authentication/);await assert.rejects(fs.access(receiptKey));
 installRecoveredKey(receipts.root,receipts.cipher,{protect:receipts.protect});assert.equal(readReceiptFile(receiptFile,{cipher:loadStorageCipher(receipts.root,{protect:receipts.protect})}).entries.get('receipt_only_fixture_1').state,'complete');
 const uploads=await fixture(t),directory=path.join(uploads.root,'uploads'),uploadKey=path.join(uploads.root,'storage-key.dpapi');await fs.mkdir(directory);const image=path.join(directory,crypto.randomUUID());writeProtectedFile(image,png,uploads.cipher);await fs.unlink(uploadKey);
 assert.throws(()=>installRecoveredKey(uploads.root,new StorageCipher(crypto.randomBytes(32)),{protect:uploads.protect}),/authentication/);await assert.rejects(fs.access(uploadKey));
 installRecoveredKey(uploads.root,uploads.cipher,{protect:uploads.protect});assert.deepEqual(readProtectedFile(image,loadStorageCipher(uploads.root,{protect:uploads.protect})),png);
});
test('migration preserves signed schedules, uncertainty, original IDs and photo bytes without plaintext leftovers',async t=>{
 const f=await fixture(t),schedules=path.join(f.root,'schedules.json'),signing=path.join(f.root,'schedule-signing-key.pem'),receipts=path.join(f.root,'receipts.jsonl');
 const store=new ScheduleStore(schedules,signing);store.read();store.write({jobs:[{id:'fixture_job',text:secret,status:'scheduled',mode:'queue'}]});const before=store.export();
 await fs.writeFile(path.join(f.root,'schedules.json.unsigned-backup'),JSON.stringify({version:1,jobs:[{id:'original',text:secret}]}));
 const journal=new Journal(receipts,{autoCompact:false});await journal.run('complete_fixture_1','send:fixture',{},async()=>({status:'queued',privateResult:secret}));await assert.rejects(journal.run('uncertain_fixture_1','send:fixture',{},async()=>{throw Error(secret);}));
 const image=crypto.randomUUID();await fs.mkdir(path.join(f.root,'uploads'));await fs.writeFile(path.join(f.root,'uploads',image),png);
 await openPromptStorage(f.root,{cipher:f.cipher});
 const current=new ScheduleStore(schedules,signing,{cipher:f.cipher});assert.equal(current.read().jobs[0].text,secret);assert.deepEqual(current.export(),before);
 for(const name of ['schedules.json','schedules.json.unsigned-backup','schedule-signing-key.pem'])assert.ok(isProtected(await fs.readFile(path.join(f.root,name))));
 assert.ok(isProtectedJournal(await fs.readFile(receipts)));assert.equal((await fs.readFile(receipts)).includes(Buffer.from(secret)),false);
 let sends=0;const restarted=new Journal(receipts,{cipher:f.cipher,autoCompact:false});await restarted.run('complete_fixture_1','send:fixture',{},async()=>{sends++;});await assert.rejects(restarted.run('uncertain_fixture_1','send:fixture',{},async()=>{sends++;}));assert.equal(sends,0);
 await restarted.run('new_fixture_request','send:fixture',{},async()=>({status:'queued'}));await restarted.compact();assert.equal(new Journal(receipts,{cipher:f.cipher,autoCompact:false}).entries.size,3);
 const loaded=await readUploadedImage(image,{directory:path.join(f.root,'uploads'),cipher:f.cipher,allowRemote:false});assert.deepEqual(loaded.bytes,png);assert.ok(isProtected(await fs.readFile(path.join(f.root,'uploads',image))));
 await openPromptStorage(f.root,{cipher:f.cipher});assert.equal(loadStorageCipher(f.root,{protect:f.protect}).keyId.toString('hex'),f.cipher.keyId.toString('hex'));
 await fs.writeFile(schedules,JSON.stringify({version:1,jobs:[]}));await assert.rejects(openPromptStorage(f.root,{cipher:f.cipher}),/downgrade/);
});
test('receipt reordering and ciphertext corruption fail closed without repeating agent work',async t=>{
 const f=await fixture(t),file=path.join(f.root,'receipts.jsonl'),journal=new Journal(file,{cipher:f.cipher,autoCompact:false});await journal.run('ordered_fixture_1','send:fixture',{},async()=>({status:'queued'}));const original=await fs.readFile(file),firstSize=original.readUInt32BE(8),second=12+firstSize,secondSize=original.readUInt32BE(second);
 const reordered=Buffer.concat([original.subarray(0,8),original.subarray(second,second+4+secondSize),original.subarray(8,second)]);await fs.writeFile(file,reordered);assert.throws(()=>readReceiptFile(file,{cipher:f.cipher}),/authentication/);
 const changed=Buffer.from(original);changed[changed.length-1]^=1;await fs.writeFile(file,changed);assert.throws(()=>readReceiptFile(file,{cipher:f.cipher}),/authentication/);
 await fs.writeFile(file,original.subarray(0,original.length-1));assert.throws(()=>readReceiptFile(file,{cipher:f.cipher}),/damaged/);
});
test('a missing key is never silently replaced when protected state exists',async t=>{
 const f=await fixture(t),file=path.join(f.root,'schedules.json');writeProtectedFile(file,Buffer.from(secret),f.cipher);await fs.unlink(path.join(f.root,'storage-key.dpapi'));
 assert.throws(()=>loadStorageCipher(f.root,{create:true,protect:f.protect}),/original storage key is missing/);assert.ok(isProtected(await fs.readFile(file)));
});
test('protected backups keep credentials and prompts encrypted, verify, and restore only to a guarded destination',async t=>{
 const f=await fixture(t);await fs.writeFile(path.join(f.root,'config.json'),JSON.stringify({fixture:true}));for(const name of ['access-token','backend-token'])await fs.writeFile(path.join(f.root,name),'synthetic_'+name);
 const schedules=path.join(f.root,'schedules.json'),signing=path.join(f.root,'schedule-signing-key.pem'),store=new ScheduleStore(schedules,signing);store.read();store.write({jobs:[{id:'job',text:secret}]});const publicKey=store.publicKey;
 const journal=new Journal(path.join(f.root,'receipts.jsonl'),{autoCompact:false});await journal.run('backup_fixture_1','send:fixture',{},async()=>({privateResult:secret}));
 await openPromptStorage(f.root,{cipher:f.cipher});const result=await createStateBackup(f.root,{version:'fixture',cipher:f.cipher}),directory=path.join(f.root,'backups',result.backupId);const manifest=await verifyStateBackup(directory,publicKey,{cipher:f.cipher});assert.equal(manifest.protection.version,1);
 for(const name of ['config.json','access-token','backend-token','schedule-signing-key.pem','schedules.json']){const raw=await fs.readFile(path.join(directory,name));assert.ok(isProtected(raw));assert.equal(raw.includes(Buffer.from(secret)),false);}
 const restored=path.join(f.root,'restored');await restoreStateBackup(directory,restored,publicKey,{cipher:f.cipher});assert.equal(JSON.parse(await fs.readFile(path.join(restored,'config.json'),'utf8')).restoreReviewRequired,true);assert.equal(await fs.readFile(path.join(restored,'access-token'),'utf8'),'synthetic_access-token');assert.equal(readReceiptFile(path.join(restored,'receipts.jsonl'),{cipher:f.cipher}).entries.get('backup_fixture_1').state,'complete');
});
test('existing signed backup generations migrate with the same IDs and original signed bytes preserved',async t=>{
 const f=await fixture(t);await fs.writeFile(path.join(f.root,'config.json'),JSON.stringify({fixture:true}));for(const name of ['access-token','backend-token'])await fs.writeFile(path.join(f.root,name),'synthetic_'+name);
 const store=new ScheduleStore(path.join(f.root,'schedules.json'),path.join(f.root,'schedule-signing-key.pem'));store.read();store.write({jobs:[{id:'original',text:secret}]});const key=store.publicKey;
 const journal=new Journal(path.join(f.root,'receipts.jsonl'),{autoCompact:false});await journal.run('legacy_backup_request','send:fixture',{},async()=>({privateResult:secret}));
 const old=await createStateBackup(f.root,{version:'original',purpose:'automatic'}),directory=path.join(f.root,'backups',old.backupId),originalManifest=await fs.readFile(path.join(directory,'manifest.json'));
 const partial=path.join(f.root,'backups',crypto.randomUUID()+'.partial');await fs.mkdir(partial);await fs.writeFile(path.join(partial,'schedules.json'),JSON.stringify({text:secret}));
 await openPromptStorage(f.root,{cipher:f.cipher});
 const result=await verifyStateBackup(directory,key,{cipher:f.cipher});assert.equal(result.backupId,old.backupId);assert.equal(result.createdAt,old.createdAt);assert.equal(result.purpose,'automatic');assert.equal(result.protection.version,1);
 assert.deepEqual(readProtectedFile(path.join(directory,'prior-manifest.cbe'),f.cipher),originalManifest);assert.equal((await fs.readFile(path.join(directory,'schedules.json'))).includes(Buffer.from(secret)),false);assert.ok(isProtected(await fs.readFile(path.join(partial,'schedules.json'))));
 await openPromptStorage(f.root,{cipher:f.cipher});await verifyStateBackup(directory,key,{cipher:f.cipher});
 const destination=path.join(f.root,'recovered');await restoreStateBackup(directory,destination,key,{cipher:f.cipher});assert.equal(readReceiptFile(path.join(destination,'receipts.jsonl'),{cipher:f.cipher}).entries.get('legacy_backup_request').state,'complete');
});
