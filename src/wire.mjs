import { BinaryReader, BinaryWriter } from '@bufbuild/protobuf/wire';

export const protocol = 'codex-bridge.protobuf.v1';

// Decode Value directly to the plain data used by the UI. The reflective
// protobuf model would otherwise build a second tree for every history page.
function readValue(bytes, depth=0) {
  if (depth>64) throw new Error('Bridge payload nesting exceeds the limit');
  const reader=new BinaryReader(bytes);
  let value=null;
  while (reader.pos<reader.len) {
    const [field,type]=reader.tag();
    if (field===1 && type===0) { reader.uint32();value=null; }
    else if (field===2 && type===1) value=reader.double();
    else if (field===3 && type===2) value=reader.string();
    else if (field===4 && type===0) value=reader.bool();
    else if ((field===5 || field===6) && type===2) {
      const entries=new BinaryReader(reader.bytes()), list=field===6;
      value=list?[]:{};
      while (entries.pos<entries.len) {
        const [entryField,entryType]=entries.tag();
        if (entryField!==1 || entryType!==2) { entries.skip(entryType,entryField);continue; }
        if (list) {value.push(readValue(entries.bytes(),depth+1));continue;}
        const entry=new BinaryReader(entries.bytes());
        let key='',child=null;
        while (entry.pos<entry.len) {
          const [part,partType]=entry.tag();
          if (part===1 && partType===2) key=entry.string();
          else if (part===2 && partType===2) child=readValue(entry.bytes(),depth+1);
          else entry.skip(partType,part);
        }
        if (key==='__proto__') Object.defineProperty(value,key,{value:child,enumerable:true,configurable:true,writable:true});
        else value[key]=child;
      }
    } else reader.skip(type,field);
  }
  return value;
}

// Write google.protobuf.Value directly into the parent buffer. Native Codex
// messages can have optional undefined properties, which are absent on the wire.
function writeValue(writer, value) {
  if (value == null) writer.uint32(8).uint32(0);
  else if (typeof value === 'string') writer.uint32(26).string(value);
  else if (typeof value === 'number') writer.uint32(17).double(value);
  else if (typeof value === 'boolean') writer.uint32(32).bool(value);
  else if (Array.isArray(value)) {
    writer.uint32(50).fork();
    for (const entry of value) { writer.uint32(10).fork(); writeValue(writer,entry); writer.join(); }
    writer.join();
  } else {
    writer.uint32(42).fork();
    for (const [key,entry] of Object.entries(value)) {
      if (entry === undefined) continue;
      writer.uint32(10).fork().uint32(10).string(key).uint32(18).fork();
      writeValue(writer,entry);
      writer.join().join();
    }
    writer.join();
  }
}

export function encodeFrame(frame) {
  let route, payload;
  if (frame.path !== undefined) { route=frame.path; payload=frame.body; }
  else if (frame.subscribe !== undefined) { route='@subscribe'; payload={subscribe:frame.subscribe,patches:frame.patches}; }
  else if (frame.event) {
    const {method,...event} = frame.event;
    route=method; payload=event;
  } else if (frame.error !== undefined) {
    const {id,...error} = frame;
    route='@error'; payload=error;
  } else { route='@result'; payload=frame.result; }
  const writer = new BinaryWriter();
  writer.uint32(10).string(route);
  if (payload !== undefined) {
    writer.uint32(18).fork();
    writeValue(writer,payload); writer.join();
  }
  if (frame.id !== undefined) writer.uint32(24).uint32(frame.id);
  const message = writer.finish(), record = new Uint8Array(5+message.length);
  new DataView(record.buffer).setUint32(1,message.length);
  record.set(message,5);
  return record;
}

export function decodeFrame(raw) {
  const data = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  if (data.length < 5 || data[0] !== 0 ||
      new DataView(data.buffer,data.byteOffset,data.byteLength).getUint32(1) !== data.length-5) {
    throw new Error('Invalid Bridge record');
  }
  const reader = new BinaryReader(data.subarray(5));
  let route, id, payload;
  while (reader.pos < reader.len) {
    const [field,type] = reader.tag();
    if (field===1 && type===2) route=reader.string();
    else if (field===2 && type===2) payload=readValue(reader.bytes());
    else if (field===3 && type===0) id=reader.uint32();
    else reader.skip(type,field);
  }
  if (!route) throw new Error('Missing Bridge route');
  if (route==='@subscribe') return {subscribe:payload?.subscribe,patches:payload?.patches,id};
  if (route==='@result') return {id,result:payload};
  if (route==='@error') return {error:payload?.error,status:payload?.status,code:payload?.code,threadId:payload?.threadId,id};
  if (route.startsWith('/api/')) return {id,path:route,...(payload===undefined ? {} : {body:payload})};
  return {event:{...payload,method:route}};
}
