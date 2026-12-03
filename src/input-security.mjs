import {HttpError} from './journal.mjs';

// Validate structure, not prose: prompts and shell examples remain literal text.
export function validateInput(value, {maxBytes=220000}={}) {
  if (!value || typeof value!=='object' || Array.isArray(value)) throw new HttpError(400,'Expected an object.');
  let nodes=0;
  function visit(v,depth) {
    if (++nodes>20000 || depth>16) throw new HttpError(400,'Request structure is too complex.');
    if (v && typeof v==='object') {
      for (const [key,child] of Object.entries(v)) {
        if (['__proto__','prototype','constructor'].includes(key)) throw new HttpError(400,'Invalid object field.');
        visit(child,depth+1);
      }
    }
  }
  visit(value,0);
  if (Buffer.byteLength(JSON.stringify(value))>maxBytes) throw new HttpError(413,'Request is too large.');
  return value;
}

export function apiUrl(raw,origin) {
  if(typeof raw!=='string' || raw.length>8192 || !/^\/api\/[a-zA-Z0-9_/-]+(?:\?[^#]*)?$/.test(raw)) throw new HttpError(400,'Invalid API path.');
  const url=new URL(raw,origin);
  if (url.origin!==new URL(origin).origin || !url.pathname.startsWith('/api/')) throw new HttpError(400,'Invalid API path.');
  return url;
}

export class RequestBudget {
  constructor({capacity=120,perSecond=4,now=Date.now}={}) { this.capacity=capacity;this.tokens=capacity;this.perSecond=perSecond;this.now=now;this.updated=now(); }
  take() {
    const now=this.now();this.tokens=Math.min(this.capacity,this.tokens+Math.max(0,now-this.updated)*this.perSecond/1000);this.updated=now;
    if(this.tokens<1)return false;
    this.tokens--;return true;
  }
}
