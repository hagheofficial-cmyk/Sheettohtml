'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { browser } = require('./helpers');

test('PDF puts all bounded tiles edge-to-edge on one tall page and cleans up on error', async (t) => {
  const { w, dom } = browser(); t.after(() => dom.window.close());
  const source = w.document.createElement('div');
  source.innerHTML = '<table><tbody><tr><td>row</td></tr></tbody></table>';
  w.HTMLTableRowElement.prototype.getBoundingClientRect = () => ({ top: 2050, bottom: 2250 });
  w.document.body.appendChild(source);
  source.getBoundingClientRect = () => ({ width: 1200, height: 300 });
  const proto = w.HTMLElement.prototype;
  Object.defineProperty(proto, 'scrollWidth', { configurable: true, get() { return this.className === 'capture-host' ? 1500 : 0; } });
  Object.defineProperty(proto, 'clientWidth', { configurable: true, get() { return this.className === 'capture-host' ? (parseFloat(this.style.width) || 0) : 0; } });
  Object.defineProperty(proto, 'scrollHeight', { configurable: true, get() { return this.className === 'capture-host' ? 52000 : 0; } });
  const tiles = [], images = [], saved = [], pdfOptions = [];
  const originalCreate = w.document.createElement.bind(w.document);
  w.document.createElement = (name, ...args) => {
    const el = originalCreate(name, ...args);
    if (name === 'canvas') { el.getContext = () => ({ fillRect() {}, drawImage() {} }); el.toDataURL = () => 'data:image/jpeg;base64,abc'; }
    return el;
  };
  w.html2canvas = async (host, opts) => {
    assert.equal(host.style.padding, '0px'); assert.equal(host.firstChild.style.width, '100%');
    tiles.push(opts); return { width: 100, height: 100, toDataURL: () => 'data:image/jpeg;base64,abc' };
  };
  w.jspdf = { jsPDF: class {
    constructor(opts) { pdfOptions.push(opts); this.internal = { pageSize: { getWidth: () => 595, getHeight: () => 842 } }; }
    addPage() {} addImage(...args) { images.push(args); } save(name) { saved.push(name); }
  } };
  const result = await w.QCCapture.downloadPdf(source, 'profile');
  assert.equal(result.width, 1500); assert.equal(result.height, 52000);
  assert.equal(pdfOptions[0].orientation, 'portrait');
  assert.ok(pdfOptions[0].format[1] <= 14400);
  assert.equal(result.pages, 1); assert.equal(images.length, tiles.length);
  assert.ok(images.length > 1, 'long profiles are captured in bounded tiles');
  const ratio = images[0][4] / 1500;
  assert.equal(images[0][2], 18); assert.equal(images[0][3], 18);
  for (let i = 1; i < images.length; i++) {
    assert.ok(Math.abs(images[i][3] - (images[i-1][3] + images[i-1][5])) < 0.001, 'tiles must touch without gaps');
  }
  assert.ok(Math.abs(images.at(-1)[3] + images.at(-1)[5] - (18 + 52000 * ratio)) < 0.001);
  let end = 0;
  for (const tile of tiles) {
    assert.equal(tile.width, 1500); assert.equal(tile.y, end); assert.ok(tile.height * tile.scale <= 6000);
    end += tile.height;
  }
  assert.equal(end, 52000); assert.deepEqual(saved, ['profile.pdf']); assert.equal(w.document.querySelector('.capture-host'), null);
  w.html2canvas = async () => { throw new Error('render failed'); };
  await assert.rejects(w.QCCapture.downloadPdf(source, 'profile'), /render failed/);
  assert.equal(w.document.querySelector('.capture-host'), null);
});

test('PDF can return a blob for ZIP without triggering a download', async t => {
  const {w,dom}=browser(); t.after(()=>dom.window.close());
  const source=w.document.createElement('div'); w.document.body.appendChild(source);
  source.getBoundingClientRect=()=>({width:1200,height:500});
  Object.defineProperty(w.HTMLElement.prototype,'scrollHeight',{configurable:true,get(){return this.className==='capture-host'?500:0}});
  const create=w.document.createElement.bind(w.document);
  w.document.createElement=(name,...args)=>{const e=create(name,...args);if(name==='canvas'){e.getContext=()=>({fillRect(){},drawImage(){}});e.toDataURL=()=> 'data:image/jpeg;base64,abc';}return e;};
  w.html2canvas=async()=>({width:100,height:100,toDataURL:()=> 'data:image/jpeg;base64,abc'}); let saved=0;
  w.jspdf={jsPDF:class {constructor(){this.internal={pageSize:{getWidth:()=>595,getHeight:()=>842}};} addPage(){} addImage(){} save(){saved++} output(type){assert.equal(type,'blob');return new w.Blob(['pdf'])}}};
  const out=await w.QCCapture.downloadPdf(source,'test',null,{blob:true});
  assert.ok(out.blob instanceof w.Blob); assert.equal(saved,0); assert.equal(w.document.querySelector('.capture-host'),null);
});

test('offscreen bulk profile clone is placed in normal flow for PDF and PNG', async t => {
  const {w,dom}=browser(); t.after(()=>dom.window.close());
  const source=w.document.createElement('div');
  source.style.cssText='position:fixed;left:-20000px;top:0;width:1200px;z-index:-1';
  source.innerHTML='<section>کارنامه یک کارشناس</section>';w.document.body.appendChild(source);
  source.getBoundingClientRect=()=>({width:1200,height:700});
  Object.defineProperty(w.HTMLElement.prototype,'scrollHeight',{configurable:true,get(){
    return this.className==='capture-host' && this.firstElementChild.style.position!=='fixed' ? 700 : 0;
  }});
  const create=w.document.createElement.bind(w.document);
  w.document.createElement=(name,...args)=>{const e=create(name,...args);if(name==='canvas'){e.getContext=()=>({fillRect(){},drawImage(){}});e.toDataURL=()=> 'data:image/jpeg;base64,abc';}return e;};
  let captures=0;
  w.html2canvas=async(host,opts)=>{
    captures++; const copy=host.firstElementChild;
    assert.equal(copy.style.position,'relative'); assert.equal(copy.style.left,'auto');
    assert.equal(copy.style.top,'auto');assert.equal(copy.style.zIndex,'auto');assert.equal(opts.height,700);
    return {width:100,height:100,toDataURL:()=> 'data:image/jpeg;base64,abc',toBlob:cb=>cb(new w.Blob(['png']))};
  };
  w.jspdf={jsPDF:class {constructor(){this.internal={pageSize:{getWidth:()=>842,getHeight:()=>595}};} addPage(){} addImage(){} output(){return new w.Blob(['pdf'])}}};
  const pdf=await w.QCCapture.downloadPdf(source,'test',null,{blob:true});
  assert.ok(pdf.blob instanceof w.Blob);assert.equal(pdf.height,700);
  const image=await w.QCCapture.imageBlob(source);assert.ok(image instanceof w.Blob);assert.equal(captures,2);
  assert.equal(source.style.position,'fixed');assert.equal(source.style.left,'-20000px');
  assert.equal(w.document.querySelector('.capture-host'),null);
});
