'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const I=require('../shared/importData'),R=require('../shared/reports');
test('Reassigning an undated summary is explicit, preserves values and refuses to overwrite another file',()=>{
 const files=[{name:'old.xlsx',team:'tele',from:'1405/08/19',to:'1405/09/19',elements:['x'],entries:[{name:'الف',score:0}]},
 {name:'other.xlsx',team:'tele',from:'1405/08/20',to:'1405/09/19',entries:[{name:'الف',score:30}]}];
 const db={callImport:{situationalFiles:files}},source={name:'old.xlsx',team:'tele',from:'1405/08/19',to:'1405/09/19'};
 assert.throws(()=>I.moveSituationalSummary(db,source,{from:'1405/08/20',to:'1405/09/19'}),/خلاصه دیگری/);
 assert.equal(files[0].from,'1405/08/19');assert.equal(files[1].entries[0].score,30);
 files.pop();I.moveSituationalSummary(db,source,{from:'1405/08/20',to:'1405/09/19'});
 assert.equal(files[0].from,'1405/08/20');assert.equal(files[0].entries[0].score,0);
 assert.throws(()=>I.moveSituationalSummary(db,source,{from:'1405/08/20',to:'1405/09/19'}),/پیدا نشد/);
});
test('A matched summary without a matching expert explains the missing score',()=>{
 const d={agents:[{name:'الف',team:'tele'}],tickets:[],socials:[],callFeedbacks:[{expertName:'الف',formType:'tele',reviewDate:'1405/09/01',score:0}],callImport:{situationalFiles:[{team:'tele',from:'1405/08/20',to:'1405/09/19',entries:[{name:'ب',score:50}]}]}};
 const p=R.agentProfile(d,'الف',{from:'1405/08/20',to:'1405/09/19'});
 assert.equal(p.finalComponents.call,0);assert.equal(p.finalComponents.situational,null);assert.match(p.situationalIssue,/نام کارشناس/);
});
