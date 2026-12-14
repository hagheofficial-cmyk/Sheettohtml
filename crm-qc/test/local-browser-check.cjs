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
 let browser;
 try {
  const exe=await binary.executablePath();
  const libraries=await chromiumModule.inflate(path.join(path.dirname(require.resolve('@sparticuz/chromium')),'..','bin','al2023.tar.br'));
  browser=await chromium.launch({executablePath:exe,args:binary.args,headless:true,env:{...process.env,LD_LIBRARY_PATH:path.join(libraries,'lib')+':'+(process.env.LD_LIBRARY_PATH||'')}});
  const ctx=await browser.newContext({viewport:{width:1440,height:900},locale:'fa-IR',acceptDownloads:true});
  const seed=fixture();seed.seq={ticket:100,social:100,agent:100,action:1,reminder:1};

  await ctx.setOffline(true);
  const page=await ctx.newPage(), errors=[], network=[]; page.on('request', req => {if (/^https?:/i.test(req.url())) network.push(req.url());});page.on('pageerror',e=>errors.push(e.stack));
  await page.goto('file://' + path.resolve(__dirname,'../../outputs/CRM-QC-Offline.html'),{waitUntil:'domcontentloaded'});
  await page.waitForFunction(() => window.UI && window.LocalApi && document.querySelector('#authGate'));
  await page.waitForTimeout(1500);
  await page.evaluate(async data => {await new Promise((resolve,reject)=>{const r=indexedDB.open('crm-qc-local-file-v1',1);r.onsuccess=()=>{const t=r.result.transaction('snapshots','readwrite');t.objectStore('snapshots').put(data,'main');t.oncomplete=resolve;t.onerror=reject;};r.onerror=reject;});},seed);
  await page.goto('file://' + path.resolve(__dirname,'../../outputs/CRM-QC-Offline.html')+'#/portfolio',{waitUntil:'domcontentloaded'});
  await page.reload({waitUntil:'domcontentloaded'});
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
  const saved=await page.evaluate(async()=>{const a=(await LocalApi.get('/api/agents'))[0]; await LocalApi.put('/api/agents/'+a.id,{subgroup:'تست ذخیره محلی'});return a.id;});
  await page.reload();
  await page.waitForSelector('#bulkTeam');
  assert.equal(await page.evaluate(async id=>(await LocalApi.get('/api/agents')).find(a=>a.id===id).subgroup,saved),'تست ذخیره محلی');
  await page.evaluate(()=>location.hash='#/callreport');
  await page.waitForSelector('#crFrame');
  const frame=page.frameLocator('#crFrame');
  await frame.locator('h1').first().waitFor({timeout:30000});
  console.log('Report loaded:',(await frame.locator('h1').first().innerText()).slice(0,80));
  assert.deepEqual(errors,[]);
  assert.deepEqual(network,[]);
  console.log('Real Chromium bulk PDF ZIP passed:',entries.length,'valid PDFs');
  await ctx.close();
 } finally {if(browser)await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
