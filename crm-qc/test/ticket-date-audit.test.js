'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const I=require('../shared/importData');
test('ticket date audit skips duplicate identities, missing codes and changed-after-preview entries',()=>{
  const db={agents:[],tickets:[
    {id:1,agentName:'الف',ticketCode:'1',reviewDate:'1405/08/01',score:17,comment:'keep'},
    {id:2,agentName:'ب',ticketCode:'2',reviewDate:'1405/08/01'},
    {id:3,agentName:'ب',ticketCode:'2',reviewDate:'1405/08/02'},
    {id:4,agentName:'پ',ticketCode:'3',reviewDate:'1405/08/01'}]};
  const incoming=[{agentName:'الف',ticketCode:'1',reviewDate:'1405/08/20'},
    {agentName:'ب',ticketCode:'2',reviewDate:'1405/08/20'},
    {agentName:'پ',ticketCode:'3',reviewDate:'1405/08/20'},
    {agentName:'پ',ticketCode:'3',reviewDate:'1405/08/21'},
    {agentName:'ت',ticketCode:'4',reviewDate:'1405/08/20'},
    {agentName:'ث',ticketCode:'',reviewDate:'1405/08/20'}];
  const preview=I.ticketDateAudit(db,incoming,null);
  assert.equal(preview.changes.length,1); assert.equal(preview.ambiguous,3);
  assert.equal(preview.missing,1); assert.equal(preview.withoutIdentity,1);
  assert.equal(db.tickets[0].reviewDate,'1405/08/01');
  db.tickets[0].reviewDate='1405/08/03';
  const stale=I.ticketDateAudit(db,incoming,preview.changes);
  assert.equal(stale.changed,0); assert.equal(stale.stale,1);
  assert.equal(db.tickets[0].reviewDate,'1405/08/03');
  const next=I.ticketDateAudit(db,incoming,null);
  assert.equal(I.ticketDateAudit(db,incoming,next.changes).changed,1);
  assert.equal(db.tickets[0].reviewDate,'1405/08/20');
  assert.equal(db.tickets[0].score,17); assert.equal(db.tickets[0].comment,'keep');
  assert.equal(db.tickets.length,4);
});

test('social date audit refuses ambiguous fingerprints and does not add missing rows',()=>{
  const row={agentName:'الف',qcAgent:'کیوسی',messenger:'ایتا',receiveTime:'10:00',replyTime:'10:10',reviewDate:'1405/08/01',score:100};
  const incoming=[{...row,reviewDate:'1405/08/20'}];
  const db={agents:[],socials:[{...row},{...row,id:2}]};
  const preview=I.socialDateAudit(db,incoming,null);
  assert.equal(preview.ambiguous,1);assert.equal(preview.changes.length,0);
  assert.equal(I.socialDateAudit(db,incoming,preview.changes).changed,0);
  db.socials=[];
  assert.equal(I.socialDateAudit(db,incoming,null).missing,1);
  assert.equal(db.socials.length,0);
});
