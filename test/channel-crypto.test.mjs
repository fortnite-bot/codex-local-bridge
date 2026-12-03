import test from 'node:test';
import assert from 'node:assert/strict';
import {SecureChannel} from '../public/channel-crypto.js';

async function pair(){
  const client=new SecureChannel('client'),server=new SecureChannel('server');
  await client.handshake(await server.handshake(await client.offer()));return {client,server};
}
test('channel protects metadata and raw images and rejects tampering, replay and reflection',async()=>{
  const {client,server}=await pair();
  const frame={id:1,path:'/api/check',body:{text:'private command'},binary:Uint8Array.of(137,80,78,71)};
  const ciphertext=await client.seal(frame);
  assert.ok(!Buffer.from(ciphertext).includes(Buffer.from('private command')));
  const tampered=ciphertext.slice();tampered[tampered.length-1]^=1;
  await assert.rejects(server.open(tampered));
  assert.deepEqual(await server.open(ciphertext),frame);
  await assert.rejects(server.open(ciphertext),/Out-of-order/);
  const reply=await server.seal({id:1,result:{ok:true}});
  await assert.rejects(server.open(reply));
  assert.deepEqual(await client.open(reply),{id:1,result:{ok:true}});
  const other=await pair();await assert.rejects(other.server.open(ciphertext));
});
test('concurrent outgoing controls keep wire order',async()=>{
  const {client,server}=await pair();
  const records=await Promise.all(Array.from({length:20},(_,id)=>client.seal({id,body:{text:'control'+id}})));
  const decoded=await Promise.all(records.map(record=>server.open(record)));
  assert.deepEqual(decoded.map(d=>d.id),Array.from({length:20},(_,id)=>id));
});
