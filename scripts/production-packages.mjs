import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from '../src/config.mjs';
const lock=JSON.parse(fs.readFileSync(path.join(ROOT,'package-lock.json'),'utf8'));
process.stdout.write(JSON.stringify(Object.entries(lock.packages).filter(([name,pkg])=>name.startsWith('node_modules/')&&!pkg.dev).map(([name])=>name)));
