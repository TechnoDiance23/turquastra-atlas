// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only
// Downloads the pinned Natural Earth file listed in demos/data-sources.json into demos/data/raw and checks its SHA-256.
// Nothing is written when the checksum differs.
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const here=dirname(fileURLToPath(import.meta.url)),demos=resolve(here,'..');
const source=JSON.parse(readFileSync(join(demos,'data-sources.json'),'utf8')).naturalEarthAdmin0_110m;
const target=join(demos,'data','raw',source.url.split('/').pop());
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
if(existsSync(target)&&sha(readFileSync(target))===source.sha256){console.log(`ok (cached) ${target}`);process.exit(0);}
const response=await fetch(source.url);
if(!response.ok)throw new Error(`download failed: HTTP ${response.status} for ${source.url}`);
const bytes=new Uint8Array(await response.arrayBuffer()),actual=sha(bytes);
if(actual!==source.sha256)throw new Error(`SHA-256 mismatch for ${source.url}: expected ${source.sha256}, got ${actual}`);
mkdirSync(dirname(target),{recursive:true});writeFileSync(target,bytes);
console.log(`ok ${target} (${bytes.byteLength} bytes, sha256 ${actual})`);
