// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only
// Builds the WebAssembly modules (release, wasm32-unknown-unknown) and copies them to build/wasm with SHA-256 sums.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
execFileSync('cargo',['build','--release','--target','wasm32-unknown-unknown','-p','turquastra-atlas-wasm','-p','turquastra-atlas-weather'],{cwd:root,stdio:'inherit'});
const out=join(root,'build','wasm');mkdirSync(out,{recursive:true});
const sums={};
for(const name of ['atlas_wasm.wasm','atlas_weather.wasm']){
 const source=join(root,'target','wasm32-unknown-unknown','release',name);
 copyFileSync(source,join(out,name));
 sums[name]=createHash('sha256').update(readFileSync(source)).digest('hex');
}
writeFileSync(join(out,'SHA256SUMS.json'),JSON.stringify(sums,null,1)+'\n');
console.log(JSON.stringify(sums));
