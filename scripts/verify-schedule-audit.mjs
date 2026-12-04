import fs from 'node:fs';
import {verifyScheduleAudit} from '../src/schedule-integrity.mjs';

const [file,key,checkpoint,...extra]=process.argv.slice(2);
if(!file||!key||extra.length){console.error('Usage: node scripts/verify-schedule-audit.mjs audit.json trusted-public-key.pem [previous-audit.json]');process.exitCode=2;}
else try{
  const audit=JSON.parse(fs.readFileSync(file,'utf8'));
  const result=verifyScheduleAudit(audit,fs.readFileSync(key),checkpoint?JSON.parse(fs.readFileSync(checkpoint,'utf8')):undefined);
  console.log(`Verified ${result.head.sequence} signed schedule revisions against the supplied public key${checkpoint?' and earlier checkpoint':''}. This verifies Bridge signatures, not the identity of an individual user.`);
}catch{console.error('Audit verification failed. Check the trusted key, revision chain and saved checkpoint.');process.exitCode=1;}
