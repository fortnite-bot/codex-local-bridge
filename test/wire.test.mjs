import test from 'node:test';
import assert from 'node:assert/strict';
import {fromBinary,fromJson,toJson,toBinary} from '@bufbuild/protobuf';
import {ValueSchema} from '@bufbuild/protobuf/wkt';
import {BinaryReader,BinaryWriter} from '@bufbuild/protobuf/wire';
import {decodeFrame,encodeFrame} from '../public/wire.js';
import {LiveSocket} from '../public/live-socket.js';

test('a broken socket falls back once for Queue and keeps the original durable request ID',async()=>{
  const frame={path:'/api/threads/t/send',body:{mode:'queue',requestId:'same_receipt_123456'}};
  const instance=Object.create(LiveSocket.prototype);
  instance.request=async f=>{assert.equal(f,frame);throw Object.assign(new Error('closed'),{network:true});};
  let attempts=0;
  const result=await instance.queue(frame,async()=>{attempts++;return {queuedId:'actual'};});
  assert.equal(attempts,1);assert.deepEqual(result,{queuedId:'actual'});
});

test('binary records interoperate with standard protobuf Value in both directions',()=>{
  const body={text:'Queue 🛰️',nested:{empty:{},bool:false,num:-2.75,values:[null,1,'']},absent:undefined};
  const frame=encodeFrame({path:'/api/chat',id:53,body});
  assert.equal(frame[0],0);assert.equal(new DataView(frame.buffer).getUint32(1),frame.length-5);
  const reader=new BinaryReader(frame.subarray(5));
  assert.deepEqual(reader.tag(),[1,2]); assert.equal(reader.string(),'/api/chat');
  assert.deepEqual(reader.tag(),[2,2]);assert.deepEqual(toJson(ValueSchema,fromBinary(ValueSchema,reader.bytes())),JSON.parse(JSON.stringify(body)));
  assert.deepEqual(reader.tag(),[3,0]);assert.equal(reader.uint32(),53);
  const data=JSON.parse('{"nested":{"__proto__":{"unsafe":true}},"numbers":[0,-1,0.5]}');
  const protobuf=new BinaryWriter().uint32(10).string('@result').uint32(18).bytes(toBinary(ValueSchema,fromJson(ValueSchema,data))).uint32(24).uint32(2).finish();
  const record=Buffer.alloc(5+protobuf.length);record.writeUInt32BE(protobuf.length,1);record.set(protobuf,5);
  assert.deepEqual(decodeFrame(record),{id:2,result:data});
  assert.equal({}.unsafe,undefined);
});

test('bad flags, truncated lengths, deep trees and broken fields are rejected',()=>{
  const record=encodeFrame({id:1,path:'/api/status'});
  assert.throws(()=>decodeFrame(record.subarray(1)));
  const bad=record.slice();bad[0]=1;assert.throws(()=>decodeFrame(bad));
  const short=record.slice(0,-1);assert.throws(()=>decodeFrame(short));
  const broken=Uint8Array.of(0,0,0,0,1,0x0a);assert.throws(()=>decodeFrame(broken));
  let value='leaf';for(let i=0;i<70;i++) value=[value];
  assert.throws(()=>decodeFrame(encodeFrame({id:1,result:value})));
});
