const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const XLSX = require('xlsx');
const htmlFile = fs.readdirSync('.').find(f => f.endsWith('.html'));
const html = fs.readFileSync(htmlFile, 'utf8').replace(/<script src="[^"]+"><\/script>/g, '');
const errors = [];
const dom = new JSDOM(html, { url: 'https://test.local/', runScripts: 'dangerously', beforeParse(window) {
    window.XLSX = XLSX;
    window.alert = msg => errors.push(msg);
    window.confirm = () => true;
    window.Chart = class { destroy() {} update() {} };
    window.HTMLCanvasElement.prototype.getContext = () => ({});
}});
const w = dom.window;
const files = fs.readdirSync('Azar Data');
function workbook(prefix) { return XLSX.readFile(path.join('Azar Data', files.find(f => f.startsWith(prefix)))); }
function evaluate(code) { return w.eval(code); }
(async () => {
    await w.doLogin('admin');
    // Exercise the actual file-change handler and serialized recovery writes.
    let recoveryText = '';
    w.fakeDirectory = { getFileHandle: async () => ({ createWritable: async () => ({
        write: async payload => { recoveryText = payload; }, close: async () => {}
    }) }) };
    evaluate('dirHandle = window.fakeDirectory');
    w.ensureExpertVoiceFolders = async () => true;
    const fileName = files.find(f => f.startsWith('qc_acc_new'));
    const bytes = fs.readFileSync(path.join('Azar Data', fileName));
    const input = w.document.getElementById('accFileInput');
    Object.defineProperty(input, 'files', { configurable:true, value:[{ name:fileName, arrayBuffer:async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }] });
    input.dispatchEvent(new w.Event('change'));
    await new Promise(resolve => setImmediate(resolve));
    await evaluate('recoverySaveQueue');
    assert.equal(JSON.parse(recoveryText).accRawData.length, 610);
    assert.ok(errors.some(message => message.includes('نمره نامعتبر')));
    const acc = w.evaluationRowsFromWorkbook(workbook('qc_acc_new'), 'account');
    evaluate('situationalSource.account = lastEvaluationSource');
    const tele = w.evaluationRowsFromWorkbook(workbook('qc_tele_new'), 'tele');
    evaluate('situationalSource.tele = lastEvaluationSource');
    assert.equal(acc.length, 610); assert.equal(tele.length, 891);
    assert.notEqual(acc[0].listeningTime, '-');
    assert.equal(tele[0].elements.call_opening_quality, undefined); // legacy spelling is retained
    assert.equal(tele[0].elements.Call_opening_quality, 1);
    assert.equal(tele[0].elements.proper_introduction, 1);
    assert.throws(() => w.evaluationRowsFromWorkbook(workbook('new_acc_form'), 'account'));
    const a = w.parseSupplementaryWorkbook(workbook('new_acc_form'), 'accountSummary');
    const t = w.parseSupplementaryWorkbook(workbook('new_tele_form'), 'teleSummary');
    const ticket = w.parseSupplementaryWorkbook(workbook('QC _ Ticket'), 'ticket');
    const social = w.parseSupplementaryWorkbook(workbook('QC _ Social'), 'social');
    assert.equal(a.rows.length, 24); assert.equal(t.rows.length, 43);
    assert.equal(a.rows[0].situationalScore, 100);
    assert.ok(a.rows[0].situationalKeys.includes('cta_and_follow_up'));
    assert.ok(!t.rows[0].situationalKeys.includes('cta_and_follow_up'));
    assert.equal(a.rows[0].situationalCounts.cta_and_follow_up, 21);
    assert.equal(t.rows[0].situationalScore, 97.37);
    assert.equal(ticket.periods['ماه مالی آذر'].start, 14050821);
    assert.equal(ticket.periods['ماه مالی آذر'].end, 14050920);
    assert.ok(ticket.periods['ماه مالی آذر'].dates.includes(14050821));
    assert.ok(social.periods.includes('1405-09 آذر'));
    assert.equal(w.finiteScore('null'), null);
    assert.equal(w.finiteScore('0'), 0);
    assert.equal(w.normalizeExpertName('علي\u200c كاظمي'), 'علی کاظمی');
    evaluate('teleRawData = ' + JSON.stringify(tele) + '; accRawData = ' + JSON.stringify(acc));
    evaluate('supplementaryData = ' + JSON.stringify({teleSummary:t.rows,accountSummary:a.rows,ticket:ticket.rows,social:social.rows,ticketPeriods:ticket.periods,socialPeriods:social.periods}) + '; supplementarySelection = {ticket:"ماه مالی آذر",social:"1405-09 آذر"}');
    w.refreshSupplementaryControls();
    const details = w.situationalDetailsForExpert('مریم بیات', 'account');
    assert.ok(details.entries.length > 0);
    assert.ok(details.entries.some(e => e.values.some(v => v.key === 'cta_and_follow_up')));
    assert.ok(details.entries.every(e => e.team === 'اکانت' && e.leadPhone && e.values.every(v => v.value === 0 || v.value === 1)));
    assert.ok(evaluate('situationalSource.account.some(row => row.callScore === null)')); // unscored calls retained
    const unscored = w.parseSituationalSource([{account_expert_name:'تست', lead_phone:123, score:'null', cta_and_follow_up:'0', mandatory_fields_recording:'null'}], [{lead_phone:'00123'}], 'account');
    assert.equal(unscored[0].leadPhone, '00123');
    assert.equal(unscored[0].elements.cta_and_follow_up, 0);
    assert.equal(unscored[0].elements.mandatory_fields_recording, undefined);
    assert.equal(unscored[0].callScore, null);
    const detailsFromOtherRole = w.situationalDetailsForExpert('مریم بیات', 'tele');
    assert.ok(detailsFromOtherRole.entries.every(e => e.team === 'تله‌سلز'));
    const roleLine = w.supplementaryLinesForExpert(acc[0].expertName, 'account');
    assert.ok(!roleLine.some(line => line.startsWith('خلاصه تله')));
    const expected = social.rows.filter(r => w.normalizeExpertName(r.name) === w.normalizeExpertName(acc[0].expertName) && r.team === 'account' && r.month === '1405-09 آذر' && r.status === 'معتبر');
    if (expected.length) assert.ok(roleLine.some(line => line.includes(`از ${expected.length} ارزیابی`)));
    const example = {name:'تست', teleCount:1, accCount:0, mlmCount:0, teleAvg:80};
    const previous = evaluate('supplementaryData');
    w.testSupplementary = {
        teleSummary:[{name:'تست',situationalScore:60}], accountSummary:[],
        ticket:[{name:'تست',team:'tele',date:14050821,score:40}],
        social:[{name:'تست',team:'tele',month:'1405-09 آذر',status:'معتبر',score:20}],
        ticketPeriods:ticket.periods, socialPeriods:social.periods
    };
    evaluate('supplementaryData = window.testSupplementary');
    let weighted = w.calculateWeightedScore(example);
    assert.equal(weighted.total, 60); // 80*.45 + 60*.25 + 40*.15 + 20*.15
    w.testSupplementary.social[0].score = 0;
    assert.equal(w.calculateWeightedScore(example).total, 57); // a real zero is not missing
    w.testSupplementary.social = [];
    assert.equal(w.calculateWeightedScore(example).total, null);
    assert.equal(w.calculateWeightedScore({...example,accCount:1}).total, null);
    w.testSupplementary = previous;
    evaluate('supplementaryData = window.testSupplementary');
    w.compileAndRenderDashboard();
    const complete = evaluate('globalRankedList.filter(x => x.weighted.total !== null)');
    assert.ok(complete.length > 0, 'real Azar sources should produce complete weighted results');
    assert.ok(complete.every(x => x.weighted.total >= 0 && x.weighted.total <= 100));
    assert.equal(evaluate('globalRankedList[0].weighted.total'), Math.max(...complete.map(x => x.weighted.total)));
    assert.ok(w.document.querySelector('#leaderboardTableBody tr td:nth-child(3)').textContent.includes('%'));
    w.openPrintMinutesWindow();
    assert.ok(w.document.getElementById('mSupplementaryZone').textContent.includes('میانگین'));
    const selected = w.document.getElementById('mExpertName').textContent.trim();
    const selectedDetails = w.situationalDetailsForExpert(selected, null);
    if (selectedDetails.entries.length) {
        const zone = w.document.getElementById('mSituationalDetails');
        assert.ok(zone.textContent.includes(selectedDetails.entries[0].leadPhone));
        evaluate('isPresentationModeActive = true');
        w.renderSituationalDetails(selected);
        assert.ok(!zone.textContent.includes(selectedDetails.entries[0].leadPhone));
        evaluate('isPresentationModeActive = false');
    }
    const expert = w.document.getElementById('mExpertName').textContent.trim();
    w.document.getElementById('mCustomNotesInput').value = 'یادداشت تست';
    w.document.getElementById('mReportPeriodInput').value = 'آذر';
    w.saveReportEdits();
    w.closeMinutesWindow(); w.openPrintMinutesWindow();
    assert.equal(w.document.getElementById('mCustomNotesInput').value, 'یادداشت تست');
    const saved = JSON.parse(JSON.stringify(w.buildRecoveryObject()));
    assert.ok(saved.reportEdits['admin:' + expert]);
    assert.equal(saved.supplementaryData.ticket.length, ticket.rows.length);
    assert.ok(saved.situationalSource.account.length > 610);
    assert.ok(saved.supplementaryData.accountSummary[0].situationalKeys.includes('cta_and_follow_up'));
    evaluate('supplementaryData.ticket = []; reportEdits = {}');
    w.applyRecoveryObject(saved);
    assert.equal(evaluate('supplementaryData.ticket.length'), ticket.rows.length);
    assert.equal(evaluate('reportEdits[' + JSON.stringify('admin:' + expert) + '].notes'), 'یادداشت تست');
    await evaluate('recoverySaveQueue');
    assert.ok(JSON.parse(recoveryText).reportEdits['admin:' + expert]);
    console.log('Integration tests passed:', acc.length, tele.length, a.rows.length, t.rows.length, ticket.rows.length, social.rows.length);
    dom.window.close();
})().catch(e => { console.error(e); dom.window.close(); process.exitCode = 1; });
