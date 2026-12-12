'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const XLSX = require('xlsx');
const P = require('../shared/parseQc');
const Import = require('../shared/importData');
const dir = path.resolve(__dirname, '..', '..', 'Azar Data');
function read(prefix, evaluation) {
  const file = fs.readdirSync(dir).find(name => name.startsWith(prefix));
  const book = XLSX.readFile(path.join(dir,file));
  let sheet = book.Sheets[evaluation ? 'Evaluations' : book.SheetNames[0]], range = 0;
  if (evaluation) {
    const grid = XLSX.utils.sheet_to_json(sheet, {header:1, defval:''});
    range = grid.findIndex(row => row.includes('نام کارشناس') && row.includes('نمره نهایی'));
  }
  return {file, rows:XLSX.utils.sheet_to_json(sheet,{range})};
}
test('Six Azar spreadsheets parse as their actual distinct sources', () => {
  const acc = read('qc_acc_new'), tele = read('qc_tele_new');
  const parsedAcc = P.parseRows(acc.rows,'account'), parsedTele = P.parseRows(tele.rows,'tele');
  assert.equal(parsedAcc.length,611); assert.equal(parsedTele.length,895);
  assert.equal(parsedAcc.filter(r=>r.score===null).length,1);
  assert.equal(parsedTele.filter(r=>r.score===null).length,4);
  assert.ok(parsedAcc.some(r=>r.redline===1));
  assert.ok(parsedAcc.some(r=>r.situationalElements && r.situationalElements.cta_and_follow_up === 0));
  assert.ok(parsedAcc[0].leadPhone); assert.notEqual(parsedAcc[0].listeningTime,'-');
  const sa = P.parseSituationalSummary(read('new_acc_form').rows), st = P.parseSituationalSummary(read('new_tele_form').rows);
  assert.equal(sa.entries.length,24); assert.equal(st.entries.length,43);
  assert.ok(sa.elements.includes('cta_and_follow_up')); assert.ok(!st.elements.includes('cta_and_follow_up'));
  assert.equal(sa.entries[0].score,100);
  const ticket = read('QC _ Ticket',true), social = read('QC _ Social',true);
  const tr = P.parseAuxiliaryRows(ticket.rows,'ticket',ticket.file,[]), sr = P.parseAuxiliaryRows(social.rows,'social',social.file,[]);
  assert.equal(tr.length,679); assert.equal(sr.length,987);
  assert.ok(tr.every(r=>r.score!==null && r.reviewDate));
  assert.ok(sr.every(r=>r.score!==null && r.reviewDate));
  const db = {tickets:[],socials:[],seq:{}};
  Import.auxiliary(db,tr,'ticket','append',ticket.file);
  assert.equal(Import.auxiliary(db,tr,'ticket','append',ticket.file).duplicates,679);
  const changed = [{...tr[0],score:12}];
  Import.auxiliary(db,changed,'ticket','replace',ticket.file);
  assert.equal(db.tickets.length,1); assert.equal(db.tickets[0].score,12);
});

test('Scoped QC users only receive summaries for permitted experts', () => {
  const Access = require('../shared/access');
  const db = { agents:[{name:'الف',team:'tele',ext:1},{name:'ب',team:'tele',ext:2}],
    tickets:[],socials:[],callFeedbacks:[],reminders:[],agentActions:{},callRaw:{secret:true},
    callImport:{ situationalFiles:[{team:'tele',entries:[{name:'الف',score:90},{name:'ب',score:40}]}] } };
  const scoped = Access.scopeDb(db,{name:'QC',role:'qc',exts:['1'],agents:[],teams:[]});
  assert.deepEqual(scoped.callImport.situationalFiles[0].entries.map(x=>x.name),['الف']);
  assert.equal(scoped.callRaw,null);
});

test('Fiscal defaults are editable, inclusive 19-to-19, and roll over years', () => {
  const F=require('../shared/fiscal');
  const defaults=F.withDefaults([], '1405/09/10');
  const azar=defaults.find(m=>m.id==='auto-1405-09');
  assert.equal(azar.from,'1405/08/19'); assert.equal(azar.to,'1405/09/19');
  assert.equal(defaults.find(m=>m.id==='auto-1406-01').from,'1405/12/19');
  const edited=F.withDefaults([{...azar,from:'1405/08/20'}], '1405/09/10');
  assert.equal(edited.find(m=>m.id===azar.id).from,'1405/08/20');
  assert.equal(F.currentMonth(defaults,'1405/09/19').id,'auto-1405-10');
});
