const crypto=require('node:crypto');
const endpoint='/api/editor-host';
const hex=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const mac=(token,...parts)=>{const h=crypto.createHmac('sha256',token);for(const part of parts)h.update(part);return h.digest('hex');};
const equal=(a,b)=>hex(a)&&hex(b)&&crypto.timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
function upgradeHeaders(token,nonce=crypto.randomBytes(32).toString('hex')){
  if(!hex(nonce))throw Error('Invalid editor channel nonce');
  return {'x-bridge-editor-nonce':nonce,'x-bridge-editor-proof':mac(token,'bridge-editor-upgrade-v1|',endpoint,'|',nonce)};
}
function verifyUpgrade(token,headers){
  const nonce=headers['x-bridge-editor-nonce'];
  return hex(nonce)&&equal(headers['x-bridge-editor-proof'],upgradeHeaders(token,nonce)['x-bridge-editor-proof'])?nonce:null;
}
function channelProof(token,role,nonce,offer,reply){
  if(!['client','server'].includes(role)||!hex(nonce))throw Error('Invalid editor channel proof');
  const digest=bytes=>crypto.createHash('sha256').update(bytes).digest();
  return mac(token,'bridge-editor-channel-v1|',role,'|',nonce,'|',digest(offer),digest(reply));
}
module.exports={endpoint,upgradeHeaders,verifyUpgrade,channelProof,equal};
