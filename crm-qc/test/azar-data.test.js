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
  assert.equal(tr.length,680); assert.equal(sr.length,987);
  assert.ok(tr.every(r=>r.score!==null));
  const undated=tr.filter(r=>!r.reviewDate); assert.equal(undated.length,1); assert.equal(undated[0].ticketCode,'10423905'); assert.equal(undated[0].ticketDate,'1405/09/05');
  assert.ok(sr.every(r=>r.score!==null && r.reviewDate));
  const db = {tickets:[],socials:[],seq:{}};
  Import.auxiliary(db,tr,'ticket','append',ticket.file);
  assert.equal(Import.auxiliary(db,tr,'ticket','append',ticket.file).duplicates,680);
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

test('Fiscal defaults are editable, inclusive 20-to-19, and roll over years', () => {
  const F=require('../shared/fiscal');
  const defaults=F.withDefaults([], '1405/09/10');
  const azar=defaults.find(m=>m.id==='auto-1405-09');
  assert.equal(azar.from,'1405/08/20'); assert.equal(azar.to,'1405/09/19');
  assert.equal(defaults.find(m=>m.id==='auto-1406-01').from,'1405/12/20');
  const edited=F.withDefaults([{...azar,from:'1405/08/21'}], '1405/09/10');
  assert.equal(edited.find(m=>m.id===azar.id).from,'1405/08/21');
  assert.equal(F.currentMonth(defaults,'1405/09/19').id,'auto-1405-09');
  assert.equal(F.currentMonth(defaults,'1405/09/20').id,'auto-1405-10');
});

test('Azar call serial dates match independent Excel and Persian calendar conversions', () => {
  const C=require('../shared/calc');
  const intl=new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn',{timeZone:'UTC',year:'numeric',month:'2-digit',day:'2-digit'});
  for (const [prefix,type] of [['qc_acc_new','account'],['qc_tele_new','tele']]) {
    const {rows}=read(prefix), parsed=P.parseRows(rows,type);
    assert.equal(rows.length,parsed.length);
    rows.forEach((row,i) => {
      for (const [source,target] of [['form_created_date','reviewDate'],['action_date','callDate']]) {
        const x=XLSX.SSF.parse_date_code(row[source]);
        assert.ok(x,source+' '+i);
        const parts=intl.formatToParts(new Date(Date.UTC(x.y,x.m-1,x.d)));
        const get=t=>parts.find(p=>p.type===t).value;
        assert.equal(parsed[i][target],`${get('year')}/${get('month')}/${get('day')}`,source+' '+i);
      }
      assert.ok(C.parseDate(parsed[i].reviewDate));
    });
  }
});

test('Undated ticket stays visible only outside date-filtered reports', () => {
  const R=require('../shared/reports');
  const ticket=read('QC _ Ticket',true);
  const rows=P.parseAuxiliaryRows(ticket.rows,'ticket',ticket.file,[]);
  const missing=rows.find(r=>r.ticketCode==='10423905');
  const db={agents:[],tickets:rows,socials:[],callFeedbacks:[],settings:{}};
  assert.ok(R.filterRows(rows,{},db).includes(missing));
  assert.ok(!R.filterRows(rows,{from:'1405/08/19',to:'1405/09/19'},db).includes(missing));
  assert.equal(R.dataStatus(db,{}).undated.tickets,1);
});

test('Azar score_calc counts and mean fixed scores correspond to the provided raw call exports', () => {
  const C=require('../shared/calc');
  for(const [rawPrefix,summaryPrefix,key] of [['qc_acc_new','new_acc_form','account_expert_name'],['qc_tele_new','new_tele_form','tele_expert_name']]) {
    const raw=read(rawPrefix).rows, summary=read(summaryPrefix).rows;
    for(const record of summary) {
      const matches=raw.filter(row=>P.nameKey(row[key])===P.nameKey(record[key]));
      const scores=matches.map(row=>C.normalizeScore(row.score)).filter(v=>v!==null);
      assert.equal(matches.length,record.forms_count,record[key]);
      if(scores.length) assert.ok(Math.abs(scores.reduce((a,b)=>a+b,0)/scores.length-record.avg_score)<0.02,record[key]);
    }
  }
});

test('Azar source evidence: Maedeh social and Mohammadreza ticket counts respect the selected interval', () => {
  const C=require('../shared/calc');
  const inRange=d=>{const j=C.parseDate(d);if(!j)return false;const s=C.formatJalali(j);return s>='1405/08/19'&&s<='1405/09/19';};
  const t=read('QC _ Ticket',true),s=read('QC _ Social',true);
  const tickets=P.parseAuxiliaryRows(t.rows,'ticket',t.file,[]).filter(r=>r.agentName==='محمدرضا محتشمیان کاشانی');
  const social=P.parseAuxiliaryRows(s.rows,'social',s.file,[]).filter(r=>r.agentName==='مائده سرمدی'&&inRange(r.reviewDate));
  assert.equal(tickets.filter(r=>inRange(r.reviewDate)).length,10);
  assert.equal(tickets.filter(r=>!r.reviewDate).length,1);
  assert.equal(social.length,13);
  assert.equal(C.round2(social.reduce((a,r)=>a+r.score,0)/social.length),98.08);
});
