// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only
// Builds the static demo into demos/dist: fetches and verifies the Natural Earth source, converts it with the
// cartographer, builds the WebAssembly modules and bundles the TypeScript with esbuild. The output has no server
// dependency and can be published as-is (GitHub Pages).
import {execFileSync} from 'node:child_process';
import {copyFileSync,cpSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const demos=resolve(dirname(fileURLToPath(import.meta.url)),'..'),root=resolve(demos,'..'),dist=join(demos,'dist');
const run=(cmd,args)=>execFileSync(cmd,args,{cwd:root,stdio:['ignore','pipe','inherit']}).toString().trim();
const skipWasm=process.argv.includes('--skip-wasm');

rmSync(dist,{recursive:true,force:true});mkdirSync(join(dist,'data'),{recursive:true});mkdirSync(join(dist,'wasm'),{recursive:true});
console.log(run('node',[join(demos,'scripts','fetch-natural-earth.mjs')]));
const source=JSON.parse(readFileSync(join(demos,'data-sources.json'),'utf8')).naturalEarthAdmin0_110m;
const raw=join(demos,'data','raw',source.url.split('/').pop()),world=join(dist,'data','world.json');
const cli=join(root,'tools','cartographer','src','cli.ts'),node=['--conditions=atlas-source',cli];
const convert=JSON.parse(run('node',[...node,'convert',raw,'--out',world,'--id','ADM0_A3','--width','65536',
 '--properties','NAME,CONTINENT,POP_EST,POP_YEAR,GDP_MD,GDP_YEAR,INCOME_GRP','--attribution',source.credit]));
const bounds=JSON.parse(run('node',[...node,'bounds',world]));
if(!skipWasm)run('node',[join(root,'scripts','build-wasm.mjs')]);
for(const f of ['atlas_wasm.wasm','atlas_weather.wasm','SHA256SUMS.json'])copyFileSync(join(root,'build','wasm',f),join(dist,'wasm',f));
const common={bundle:true,format:'esm',target:'es2022',conditions:['atlas-source'],sourcemap:true,minify:true,legalComments:'linked',logLevel:'warning'};
await build({...common,entryPoints:[join(demos,'src','main.ts')],outfile:join(dist,'main.js')});
await build({...common,entryPoints:[join(root,'packages','workers','src','mesh-worker.ts')],outfile:join(dist,'mesh-worker.js')});
cpSync(join(demos,'static'),dist,{recursive:true});
copyFileSync(join(root,'LICENSE'),join(dist,'LICENSE.txt'));
copyFileSync(join(root,'LICENSES','ISC.txt'),join(dist,'LICENSE-ISC-earcut.txt'));
writeFileSync(join(dist,'data','sources.json'),JSON.stringify({...source,conversion:convert,bounds},null,1)+'\n');
writeFileSync(join(dist,'.nojekyll'),'');
console.log(JSON.stringify({dist,regions:convert.regions,points:convert.points,geometrySha256:bounds.outputSha256}));
