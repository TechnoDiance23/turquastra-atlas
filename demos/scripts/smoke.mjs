// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only
// Browser smoke test for the built demo: serves demos/dist, opens it in headless Chromium (playwright-core), waits for
// start-up, clicks a country, checks the selection panel and saves screenshots. Chromium is not bundled: pass its path
// with CHROMIUM_PATH, or install Playwright's browsers (npx playwright install chromium).
//   node demos/scripts/smoke.mjs [--out docs/images]
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname,join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

const dist=resolve(dirname(fileURLToPath(import.meta.url)),'..','dist');
const outArg=process.argv.indexOf('--out'),out=outArg>0?resolve(process.argv[outArg+1]):dist;
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.txt':'text/plain','.map':'application/json'};
const server=createServer(async(req,res)=>{
 try{const path=decodeURIComponent(new URL(req.url,'http://x').pathname);const file=join(dist,path.endsWith('/')?path+'index.html':path);
  if(!file.startsWith(dist))throw new Error('outside');const body=await readFile(file);res.writeHead(200,{'content-type':types[extname(file)]??'application/octet-stream'});res.end(body);}
 catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base=`http://127.0.0.1:${server.address().port}/`;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--no-sandbox']});
const failures=[];
try{
 const page=await browser.newPage({viewport:{width:1400,height:860}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.goto(base+'?layer=pop');
 await page.waitForFunction(()=>document.body.dataset.ready,null,{timeout:60000});
 const ready=await page.evaluate(()=>document.body.dataset.ready);
 if(ready!=='true')failures.push(`demo did not start: ${await page.textContent('#status')}`);
 const box=await page.locator('#map').boundingBox();
 // Somewhere in central Africa on the default overview.
 await page.mouse.click(box.x+box.width*.53,box.y+box.height*.62);
 await page.waitForTimeout(300);
 const selection=(await page.textContent('#selection'))??'';
 if(!/\([A-Z]{3}\)/.test(selection))failures.push(`clicking a country did not select it: "${selection}"`);
 await page.screenshot({path:join(out,'demo.png')});
 await page.locator('input[value=globe]').check();await page.waitForTimeout(400);
 await page.screenshot({path:join(out,'demo-globe.png')});
 const engine=await page.textContent('#engine');
 if(errors.length)failures.push(`page errors: ${errors.join(' | ')}`);
 console.log(JSON.stringify({ready,selection:selection.trim(),engine,renderer:await page.evaluate(()=>{const g=document.createElement('canvas').getContext('webgl2');return g?g.getParameter(g.VERSION):null;}),failures},null,1));
}finally{await browser.close();server.close();}
process.exitCode=failures.length?1:0;
