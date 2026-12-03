import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {RUNTIME} from './config.mjs';
import {HttpError} from './journal.mjs';

const root=path.join(RUNTIME,'uploads');
export const imageLimit=16*1024*1024;
export async function uploadImage(bytes) {
  if(!(bytes instanceof Uint8Array) || !bytes.length || bytes.length>imageLimit)throw new HttpError(413,'Choose an image up to 16 MB.');
  const prefix=Buffer.from(bytes);
  const mime=prefix.length>=24 && prefix.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && prefix.toString('ascii',12,16)==='IHDR'?'image/png':prefix.length>=4 && prefix[0]===255 && prefix[1]===216 && prefix[2]===255?'image/jpeg':prefix.length>=20 && prefix.toString('ascii',0,4)==='RIFF' && prefix.toString('ascii',8,12)==='WEBP' && ['VP8 ','VP8L','VP8X'].includes(prefix.toString('ascii',12,16))?'image/webp':null;
  if(!mime)throw new HttpError(415,'Choose a JPEG, PNG or WebP image.');
  await fs.mkdir(root,{recursive:true});
  const id=crypto.randomUUID(),file=path.join(root,id);
  await fs.writeFile(file,bytes,{flag:'wx',mode:0o600});
  return {id,mime};
}
export async function messageInput(text,attachments=[]) {
  if(!Array.isArray(attachments) || attachments.length>4)throw new HttpError(400,'Attach up to four images.');
  const input=text.trim()?[{type:'text',text,text_elements:[]}]:[];
  for(const id of attachments){
    if(typeof id!=='string' || !/^[0-9a-f-]{36}$/.test(id))throw new HttpError(400,'Invalid image attachment.');
    const file=path.join(root,id);
    try{await fs.access(file);}catch{throw new HttpError(404,'An attached image is unavailable. Attach it again.');}
    input.push({type:'localImage',path:file});
  }
  return input;
}
