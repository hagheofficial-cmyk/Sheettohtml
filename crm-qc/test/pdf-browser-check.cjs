/* Optional real Chromium regression: npm i --no-save --package-lock=false playwright-core @sparticuz/chromium */
'use strict';
const {chromium}=require('playwright-core');
const chromiumModule=require('@sparticuz/chromium'), binary=chromiumModule.default||chromiumModule;
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const JSZip=require('jszip');
const {fixture}=require('./helpers');
const root=path.join(__dirname,'..','public');
const mime={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.woff2':'font/woff2','.svg':'image/svg+xml','.ico':'image/x-icon','.json':'application/json'};
(async()=>{
 const server=http.createServer((req,res)=>{
   const pathname=decodeURIComponent(new URL(req.url,'http://test').pathname);
   const full=path.resolve(root,'.'+(pathname==='/'?'/index.html':pathname));
   if(!full.startsWith(root+path.sep)) {res.writeHead(403).end();return;}
   fs.readFile(full,(err,data)=>{if(err){res.writeHead(404).end();return;}res.writeHead(200,{'Content-Type':mime[path.extname(full)]||'application/octet-stream'});res.end(data)});
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 let browser;
 try {
  const exe=await binary.executablePath();
  const libraries=await chromiumModule.inflate(path.join(path.dirname(require.resolve('@sparticuz/chromium')),'..','bin','al2023.tar.br'));
  browser=await chromium.launch({executablePath:exe,args:binary.args,headless:true,env:{...process.env,LD_LIBRARY_PATH:path.join(libraries,'lib')+':'+(process.env.LD_LIBRARY_PATH||'')}});
  const ctx=await browser.newContext({viewport:{width:1440,height:900},locale:'fa-IR',acceptDownloads:true});
  const seed=fixture();seed.seq={ticket:100,social:100,agent:100,action:1,reminder:1};
  await ctx.addInitScript(data=>localStorage.setItem('crmqc.db.v1',JSON.stringify(data)),seed);
  await ctx.route('**/api/**',route=>route.abort());
  const page=await ctx.newPage(), errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/#/portfolio`,{waitUntil:'domcontentloaded'});
  await page.waitForSelector('#bulkTeam',{timeout:30000});
  await page.selectOption('#bulkTeam','Tele Sales');
  await page.selectOption('#bulkFiscal','auto-1405-07');
  await page.selectOption('#bulkFormat','pdf');
  const downloadPromise=page.waitForEvent('download',{timeout:120000});
  await page.click('#bulkStart');
  const download=await downloadPromise;
  const zip=await JSZip.loadAsync(fs.readFileSync(await download.path()));
  const entries=Object.keys(zip.files).filter(x=>x.endsWith('.pdf'));
  assert.equal(entries.length,2,JSON.stringify(Object.keys(zip.files)));
  assert.ok(!zip.file('خطاهای خروجی.txt'));
  for(const name of entries){const pdf=await zip.file(name).async('nodebuffer');assert.equal(pdf.subarray(0,5).toString(),'%PDF-');assert.ok(pdf.length>5000);assert.ok((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length===1);assert.match(pdf.toString('latin1'),/\/Subtype\s*\/Image/);}
  assert.equal(await page.locator('.capture-host').count(),0);
  assert.deepEqual(errors,[]);
  console.log('Real Chromium bulk PDF ZIP passed:',entries.length,'valid PDFs');
  await ctx.close();
 } finally {if(browser)await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
