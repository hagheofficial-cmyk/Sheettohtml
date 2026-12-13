'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../shared/reports');
const A = require('../shared/access');

function db(){return {agents:[{id:1,name:'الف',team:'tele',ext:100},{id:2,name:'ب',team:'account',ext:200}], settings:{}, agentActions:{},
  tickets:[{agentName:'الف',reviewDate:'1405/09/05',score:40,sourceFile:'ticket.xlsx',team:'tele'}],
  socials:[{agentName:'الف',reviewDate:'1405/09/05',score:20,sourceFile:'social.xlsx',team:'tele'}],
  callFeedbacks:[{expertName:'الف',reviewDate:'1405/09/05',formType:'tele',score:80,sourceFile:'call.xlsx',elements:{}}],
  callImport:{situationalFiles:[{name:'summary.xlsx',team:'tele',from:'1405/08/19',to:'1405/09/19',elements:[],entries:[{name:'الف',score:60}]}]},fiscalMonths:[]};}
const q={from:'1405/08/19',to:'1405/09/19'};
function profile(d){return R.agentProfile(d,'الف',q)}
test('missing components redistribute only over present scores, and zero stays present', () => {
  let d=db(); assert.equal(profile(d).finalScore,60);
  d.socials=[]; assert.equal(profile(d).finalScore,67.06); // (80*45+60*25+40*15)/85
  assert.deepEqual(profile(d).finalWeights,{call:52.94,situational:29.41,ticket:17.65,social:null});
  d.tickets=[];d.callFeedbacks=[];
  assert.equal(profile(d).finalScore,60, 'situational-only form inferred from registered team');
  d.callImport.situationalFiles=[]; assert.equal(profile(d).finalScore,null);
  d.tickets=[{agentName:'الف',reviewDate:'1405/09/05',score:0}];
  assert.equal(profile(d).finalScore,0); assert.equal(profile(d).finalWeights.ticket,100);
  assert.equal(R.portfolioAgents(d,q).find(x=>x.name==='الف').finalScore,0);
});

test('mismatched summary is excluded with a visible warning; other scores are reweighted', () => {
  let d=db();d.callImport.situationalFiles[0].to='1405/09/20';
  const p=profile(d);assert.equal(p.finalScore,60);assert.equal(p.finalComponents.situational,null);
  assert.match(p.situationalIssue,/بازه/);assert.equal(p.finalWeights.call,60);
});

test('data status groups sources by team and editable inclusive fiscal periods', () => {
  const d=db();d.fiscalMonths=[{id:'auto-1405-09',name:'آذر اصلاح‌شده',from:'1405/08/20',to:'1405/09/19'}];
  const query={from:'1405/08/20',to:'1405/09/19'};
  d.callImport.situationalFiles[0].from=query.from;
  const x=R.dataStatus(d,query), line=x.byTeamMonth.find(x=>x.team==='tele');
  assert.equal(line.month,'آذر اصلاح‌شده'); assert.equal(line.ticketCount,1);assert.equal(line.socialCount,1);assert.equal(line.callCount,1);assert.equal(line.situationalCount,1);
  assert.deepEqual(x.sourceFiles.map(x=>x.type).sort(),['call','situational','social','ticket']);
  assert.ok(x.sourceFiles.every(f=>f.months.includes('آذر اصلاح‌شده')));
  const projection=R.clientReadModel(d);assert.deepEqual(R.dataStatus(projection,query).byTeamMonth,x.byTeamMonth);
  d.callFeedbacks[0].reviewDate='1405/09/19';
  const all=R.dataStatus(d,{}).byTeamMonth.filter(x=>x.callCount);
  assert.equal(all.length,1,'boundary 19 belongs only to the ending fiscal period');
  d.callFeedbacks[0].reviewDate='1405/09/20';
  const next=R.dataStatus(d,{}).byTeamMonth.filter(x=>x.callCount);
  assert.equal(next.length,1);assert.notEqual(next[0].month,all[0].month);
});

test('limited user sees neither file inventory nor fiscal rows belonging to other experts', () => {
  let d=db();d.agents[0].qcAgents=['QC'];
  d.tickets.push({agentName:'ب',reviewDate:'1405/09/05',score:99,sourceFile:'secret.xlsx'});
  d.callImport.situationalFiles.push({name:'secret-summary.xlsx',team:'account',from:q.from,to:q.to,entries:[{name:'ب',score:99}]});
  const scoped=A.scopeDb(d,{name:'QC',role:'qc',exts:['100'],agents:[],teams:[]});
  const x=R.dataStatus(scoped,q); assert.ok(!x.sourceFiles.some(f=>f.name==='secret.xlsx')); assert.ok(!x.byTeamMonth.some(f=>f.team==='account')); assert.ok(!x.sourceFiles.some(f=>f.name==='secret-summary.xlsx'));
});
