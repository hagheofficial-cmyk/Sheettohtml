'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const X = require('xlsx');
const { browser, fixture, settle, go, pickMulti, clone } = require('./helpers');

for (const build of ['public', 'offline']) {
  test(build + ': global dates, reports, expert portfolio, data center and analysis UI', async (t) => {
    const env = browser(build), { w, dom, errors, workbooks } = env;
    t.after(() => dom.window.close());
    await w.App.boot(); w.App.bindDateRangeUI();
    const $ = (selector) => w.document.querySelector(selector);
    const $$ = (selector) => [...w.document.querySelectorAll(selector)];
    const text = (selector) => $(selector).textContent;

    await t.test('dashboard has calls and a single global range that accepts Persian input', async () => {
      await go(w, 'dashboard');
      assert.equal(text('#cntC'), '۷');
      assert.equal($('#dFrom'), null); // competing per-page filters removed
      $('#gFrom').value = '۱۴۰۵/۶/۲۰'; $('#gTo').value = '۱۴۰۵/۶/۲۰';
      $('#globalRange').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
      await settle();
      assert.equal(text('#cntC'), '۵'); assert.equal(text('#cntT'), '۲');
      assert.equal($('#gFrom').value, '1405/06/20');
      assert.equal(w.App.dateRange.to, '1405/06/20');
      assert.ok(text('#footCounts').includes('۵ تماس'));
      const dist = w.App.charts.find((chart) => chart.canvas.id === 'chDist');
      assert.deepEqual(clone(dist.config.data.datasets[0].data), [3, 1, 1, 1]);
    });

    await t.test('invalid/reversed inputs do not change the applied range; calendar preserves its icon', async () => {
      $('#gFrom').value = '1405/13/40';
      $('#globalRange').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true })); await settle();
      assert.ok($('#gFrom').classList.contains('invalid'));
      assert.equal(w.App.dateRange.from, '1405/06/20'); assert.equal(text('#cntC'), '۵');
      $('#gFrom').value = '1405/06/21'; $('#gTo').value = '1405/06/20';
      $('#globalRange').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true })); await settle();
      assert.ok(text('#gRangeNote').includes('شروع')); assert.equal(text('#cntC'), '۵');
      w.App.syncDateRangeUI();
      $('#gFromBtn').click();
      const selected = $('.jcal-day.sel'); assert.ok(selected); selected.click(); await settle();
      assert.ok($('#gFromBtn i.fa-calendar')); assert.equal($('#gFrom').value, '1405/06/20');
    });

    await t.test('call reports use seven aggregate columns, N/A counts, per-call marks and redline popup', async () => {
      await go(w, 'reports');
      $('#typeTabs button[data-t="call"]').click(); await settle();
      assert.ok(text('#chartsRow').includes('تعداد ریت بر اساس فرم ها'));
      assert.deepEqual($$('#elemCardWrap table thead th').map((node) => node.textContent),
        ['المان', 'رعایت شده', 'عدم رعایت', 'موضوعیت نداشته', 'مجموع', 'نرخ رعایت', 'نرخ عدم رعایت']);
      pickMulti(w, 'کارشناس', ['کارشناس الف']); await settle();
      assert.equal($$('#callDetailCard .call-detail-table tbody > tr').length, 4);
      const headers = $$('#callDetailCard table thead th').map((node) => node.textContent);
      assert.deepEqual(headers.slice(0, 3), ['نام کارشناس', 'نمره کلی تماس', 'نام شریک']);
      assert.equal(headers.at(-1), 'ردلاین ها');
      assert.equal($('#callDetailCard tbody tr').lastElementChild.textContent, '-');
      $('#tblWrap [data-call-group]').click();
      assert.ok(text('.modal-body').includes('گفتار نامناسب')); assert.equal($('.modal-body script'), null);
      $('.modal-back:last-child .modal-head .x').click();
      $('#levelTabs [data-l="team"]').click(); await settle();
      $('#tblWrap [data-call-group]').click();
      assert.equal($$('.modal-body tbody tr').length, 1); assert.ok(text('.modal-body').includes('کارشناس الف'));
      $('.modal-back:last-child .modal-head .x').click();
      $('#levelTabs [data-l="agent"]').click(); await settle();
      assert.ok($$('#callDetailCard .tri-value').some((node) => node.textContent === '1'));
      assert.ok($$('#callDetailCard .tri-value').some((node) => node.textContent === '0'));
      assert.ok($$('#callDetailCard .tri-value').some((node) => node.textContent === '-'));
      $('#callDetailCard [data-call-redline]').click();
      assert.ok(text('.modal-body').includes('علت ردلاین'));
      assert.ok(text('.modal-body').includes('"گفتار نامناسب"'));
      assert.equal($('.modal-body script'), null);
      $('.modal-back:last-child .modal-head .x').click();
      await w.App.setDateRange({ from: '1405/06/21', to: '1405/06/21' });
      assert.equal($('#typeTabs button.active').dataset.t, 'call');
      assert.equal($$('#callDetailCard tbody > tr').length, 1); // selected expert persists
      await w.App.setDateRange({ from: '1405/06/20', to: '1405/06/20' });
      $('#btnXls').click(); await settle();
      const workbook = workbooks.at(-1).wb;
      assert.ok(workbook.SheetNames.includes('المان‌های کلی'));
      assert.ok(workbook.SheetNames.includes('جزئیات Telesales'));
      const rows = X.utils.sheet_to_json(workbook.Sheets['المان‌های کلی'], { header: 1 });
      assert.equal(rows[0][3], 'موضوعیت نداشته');
      assert.equal(X.utils.sheet_to_json(workbook.Sheets['جزئیات Telesales'], { header: 1 }).length, 5);
    });

    await t.test('expert roster includes unrated experts; requested columns and expandable history are exact', async () => {
      await go(w, 'portfolio/' + encodeURIComponent('کارشناس الف'));
      assert.equal(text('#pAll h3'), 'کارشناس ها');
      assert.equal($$('#pAll tbody tr').length, fixture().agents.length);
      assert.deepEqual($$('#pAll thead th').map((node) => node.textContent), ['کارشناس', 'تیم', 'تعداد ریت تیکت', 'میانگین نمره تیکت',
        'تعداد ریت سوشال', 'میانگین نمره سوشال', 'تعداد ریت تماس', 'میانگین نمره تماس', 'ردلاین', 'نمره نهایی وزنی', 'میانگین ساده ریت‌ها']);
      assert.ok(text('#pBody').includes('نرخ موفقیت معیار‌ها — Telesales'));
      assert.ok(text('#pBody').includes('ردلاین‌ها'));
      assert.equal(text('#pBody').includes('تفکیک به‌ازای هر تاریخ'), false);
      assert.equal(text('#pBody').includes('تفکیک به‌ازای هر فایل'), false);
      /* همه‌ی ریت‌ها در یک جدول با یک ردیف مستقل برای هر تماس. */
      assert.equal($$('table#pCallHistory').length, 1);
      assert.equal($$('#pCallHistory tbody > tr').length, 4);
      assert.equal(text('#pCallHistory').includes('جزئیات بیشتر'), false);
      const headings = $$('#pCallHistory thead tr:last-child th').map((node) => node.textContent);
      assert.deepEqual(headings.slice(0, 5), ['تاریخ بررسی', 'لید و شماره تماس', 'فرم', 'کارشناس QC', 'نمره']);
      assert.deepEqual(headings.slice(-3), ['ردلاین', 'زمان تماس', 'کامنت QC']);
      assert.ok(headings.length > 8, 'معیارها ستون‌های مستقل دارند');
      assert.equal($$('#pCallHistory .profile-elements, #pCallHistory table').length, 0);
      assert.ok(text('#pCallDetails-0').includes('۹۰ ثانیه'));
      assert.ok(text('#pCallDetails-1').includes('زمان شنود: ۴۰ ثانیه'));
      $('#pCallDetails-1 [data-call-redline]').click();
      assert.ok(text('.modal-body').includes('گفتار نامناسب')); $('.modal-back:last-child .modal-head .x').click();
      const alpha = $$('#pAll tbody tr').find((node) => node.dataset.name === 'کارشناس الف');
      assert.ok(alpha.children[8].textContent.includes('تماس: ۱'));
      assert.equal(alpha.children[8].textContent.includes('سوشال'), false); // SLA failure is not a redline.
      const unrated = $$('#pAll tbody tr').find((node) => node.dataset.name === 'کارشناس بدون ریت');
      assert.equal(unrated.lastElementChild.textContent, '—');
      assert.equal(unrated.children[9].textContent, '—');
      pickMulti(w, 'تیم کارشناس', ['Tele Sales']); await settle();
      assert.equal($$('#pAll tbody tr').length, 2);
      $$('#pAll tbody tr').find((node) => node.dataset.name === 'کارشناس بدون ریت').click();
      await settle();
      assert.ok(text('#pBody').includes('کارشناس بدون ریت'));
      assert.ok(text('#pBody').includes('بدون دیتای ریت تماس'));
      $('#pXls').click();
      assert.equal(workbooks.at(-1).wb.SheetNames.includes('روزانه ترکیبی'), false);
    });

    await t.test('data center counts live ratings by each team rather than stale import metadata', async () => {
      await go(w, 'data');
      assert.equal($$('#statusTeams tbody tr').length, 2);
      const tele = $$('#statusTeams tbody tr').find((row) => row.firstElementChild.textContent === 'Tele Sales');
      assert.deepEqual([...tele.children].slice(0,5).map((cell) => cell.textContent), ['Tele Sales', '۱', '۲', '۴', '۷']);
      assert.ok(text('#statusGrid').includes('۵')); assert.equal(text('#statusGrid').includes('۹۹۹'), false);
      assert.ok(text('#statusUndated').includes('۱ رکورد'));
      await w.App.setDateRange({ from: '1405/06/21', to: '1405/06/21' });
      assert.ok(text('#statusRange').includes('۲۱'));
      assert.equal($$('#statusTeams tbody tr').reduce((sum, row) => sum + Number(w.QCCalc.faToEn(row.children[3].textContent)), 0), 1);
      await w.App.setDateRange({ from: '1405/06/20', to: '1405/06/20' });
    });

    await t.test('call analysis keeps only the horizontal criteria matrices; both chart windows are gone', async () => {
      await go(w, 'call-analysis');
      assert.equal($('#chMonthly'), null); assert.equal($('#chElements'), null);
      assert.ok(text('#anBody').includes('ماتریس خطای کارشناس'));
      assert.ok(text('#anBody').includes('رتبه‌بندی کارشناسان'));
      assert.equal(w.App.charts.length, 0);
      $('#formTabs button[data-t="Tele Sales"]').click(); await settle();
      assert.equal($('#chMonthly'), null); assert.equal($('#chElements'), null);
      assert.equal(w.App.charts.length, 0);
      assert.ok(text('#anBody').includes('ماتریس خطای کارشناس'));
      await w.App.setDateRange({ from: '1405/06/21', to: '1405/06/21' });
      assert.equal($('#formTabs button.active').dataset.t, 'Tele Sales');
      $('#fReset').click(); await settle();
      assert.equal($('#chMonthly'), null); assert.equal($('#chElements'), null);
    });

    await t.test('global range persists on navigation; ticket/social lists and exports honor the same day', async () => {
      await w.App.setDateRange({ from: '1405/06/20', to: '1405/06/20' });
      await go(w, 'tickets'); assert.equal($$('#tblWrap tbody tr').length, 2);
      await go(w, 'socials'); assert.equal($$('#tblWrap tbody tr').length, 2);
      assert.equal($('#gFrom').value, '1405/06/20'); assert.ok(w.localStorage.getItem('crmqc.dateRange.v1').includes('1405/06/20'));
      $('#gReset').click(); await settle();
      assert.equal($('#gFrom').value, ''); assert.equal($('#gTo').value, '');
      assert.equal($$('#tblWrap tbody tr').length, 3);
      assert.equal(w.App.withDateRange('/api/backup', 'GET'), '/api/backup');
      await w.App.setDateRange({ from: '1405/06/20', to: '1405/06/20' });
      assert.ok(w.App.withDateRange('/api/portfolio/101', 'GET').includes('from=1405%2F06%2F20'));
      assert.equal(w.App.withDateRange('/api/calls', 'DELETE'), '/api/calls');
    });

    await t.test('independent-report new-tab link and reload use the current global day, not the initial one', async () => {
      await go(w, 'callreport');
      assert.ok($('#crFrame').src.includes('qcFrom=1405%2F06%2F20'));
      await w.App.setDateRange({ from: '1405/06/21', to: '1405/06/21' });
      assert.ok($('#crNewTab').href.includes('qcFrom=1405%2F06%2F21'));
      $('#crReload').click();
      assert.ok($('#crFrame').src.includes('qcFrom=1405%2F06%2F21'));
    });

    await t.test('all existing routes still render without JavaScript/chart lifecycle errors', async () => {
      for (const route of ['dashboard', 'reports', 'portfolio', 'data', 'call-analysis', 'callreport', 'tickets', 'socials', 'tickets/new', 'socials/new', 'directory', 'agents', 'expert-ref']) {
        await go(w, route);
        assert.equal(text('#content').includes('خطا در بارگذاری بخش'), false, route);
        assert.ok($('#globalRange'), route);
      }
      assert.deepEqual(errors, []);
    });
  });
}

test('rapid date changes discard stale dashboard responses instead of attributing data to the wrong day', async (t) => {
  const { w, dom } = browser(); t.after(() => dom.window.close());
  await w.App.boot(); await go(w, 'dashboard');
  const original = w.UI.api.get, pending = [];
  w.UI.api.get = (url) => {
    if (!url.startsWith('/api/dashboard')) return original(url);
    const scoped = w.App.withDateRange(url, 'GET');
    return new Promise((resolve) => { w.LocalApi.get(scoped).then((data) => pending.push({ resolve, data })); });
  };
  const first = w.App.setDateRange({ from: '1405/06/20', to: '1405/06/20' }); await settle();
  const second = w.App.setDateRange({ from: '1405/06/21', to: '1405/06/21' }); await settle();
  assert.equal(pending.length, 2);
  pending[1].resolve(pending[1].data); await second;
  assert.equal(w.document.querySelector('#cntC').textContent, '۱');
  pending[0].resolve(pending[0].data); await first;
  assert.equal(w.document.querySelector('#cntC').textContent, '۱');
  assert.equal(w.App.dateRange.from, '1405/06/21');
});

test('analysis keeps the horizontal criteria matrix and drops the two removed chart windows', async (t) => {
  const data = fixture(); data.callFeedbacks = [{ ...data.callFeedbacks[0], score: 0 }];
  const { w, dom } = browser('public', data); t.after(() => dom.window.close());
  await w.App.boot(); await go(w, 'call-analysis');
  w.document.querySelector('#formTabs button[data-t="Tele Sales"]').click(); await settle();
  /* روند ماهانه و نرخ موفقیت المان‌ها عمداً حذف شده‌اند (درخواست کاربر) */
  assert.equal(w.document.querySelector('#chMonthly'), null);
  assert.equal(w.document.querySelector('#chElements'), null);
  assert.equal(w.App.charts.length, 0);
  assert.ok(w.document.querySelector('#content .tbl'), 'ماتریس/جدول معیارها باقی می‌ماند');
});

/* باگ گزارش‌شده در نسخه‌ی Apps Script: از «تحلیل ریت تماس» روی ردیف کارشناس
 * کلیک می‌شد، صفحه به «پرونده کارشناس» می‌رفت و پاپ‌آپ خالی/خطای
 * «Cannot read properties of null (reading 'replaceWith')» می‌داد، چون ناوبری
 * هم‌زمان دو رندر را شروع می‌کند و رندر اول با سلکتورهای سراسری به نمای دوم
 * دست می‌زد. این تست همان توالی را بازتولید می‌کند.
 */
test('overlapping navigations never leave the expert portfolio half-rendered', async (t) => {
  const { w, dom, errors } = browser(); t.after(() => dom.window.close());
  await w.App.boot(); w.App.bindDateRangeUI();
  /* دو ناوبری پشت‌سرهم بدون انتظار — همان چیزی که hashchange/کلیک دوگانه می‌سازد */
  w.location.hash = '#/dashboard';
  const a = w.App.route();
  w.location.hash = '#/portfolio';
  const b = w.App.route();
  await Promise.all([a, b]);
  await settle();
  const content = w.document.querySelector('#content');
  assert.equal(content.textContent.includes('خطا در بارگذاری بخش'), false);
  assert.ok(content.querySelector('#pAll'));
  const names = [...content.querySelectorAll('#pAll tbody tr')].map((tr) => tr.dataset.name);
  for (const agent of fixture().agents) assert.ok(names.includes(agent.name), agent.name + ' در فهرست است');
  assert.ok(content.querySelector('#pTeamSlot') === null, 'اسلات تیم با کنترل چندانتخابی جایگزین شده است');
  assert.deepEqual(errors, []);
  /* کلیک روی سطر = پاپ‌آپ پُر، نه خالی */
  content.querySelector('#pAll tbody tr[data-name="کارشناس الف"]').click();
  await settle();
  const body = w.document.querySelector('#pBody');
  assert.ok(body, 'پاپ‌آپ پرونده باز شد');
  assert.ok(body.textContent.includes('کارشناس الف'));
  assert.ok(body.textContent.includes('سوابق ریت تماس'));
  /* بازطراحی پرونده، فهرست کارت‌ها را با ماتریس تک‌جدولی جایگزین کرده است */
  assert.ok(body.querySelectorAll('#pCallHistory tbody tr.profile-call-row').length > 0, 'تماس‌ها داخل پاپ‌آپ دیده می‌شوند');
});

test('portfolio explains an empty result for the current range and offers all dates', async (t) => {
  /* داده‌ی نمونه در 1405/06 است؛ بازه‌ی پیش‌فرض «ماه جاری» هیچ رکوردی ندارد */
  const data = fixture(); data.settings.defaultPreset = 'cur';
  const { w, dom } = browser('public', data); t.after(() => dom.window.close());
  await w.App.boot(); w.App.bindDateRangeUI();
  await go(w, 'portfolio');
  w.document.querySelector('#pAll tbody tr[data-name="کارشناس الف"]').click();
  await settle();
  let body = w.document.querySelector('#pBody');
  assert.ok(body, 'پاپ‌آپ حتی بدون داده باز می‌شود');
  assert.ok(body.textContent.includes('هیچ ریتی برای این کارشناس'), 'دلیل خالی‌بودن نوشته می‌شود');
  body.querySelector('#pSeeAll').click();
  await settle(); await settle();
  body = w.document.querySelector('#pBody');
  assert.equal(body.textContent.includes('هیچ ریتی برای این کارشناس'), false);
  assert.ok(body.querySelectorAll('#pCallHistory tbody tr.profile-call-row').length > 0, 'با «همه تاریخ‌ها» تماس‌ها می‌آیند');
});

test('data center links an unmatched name and edits a fiscal month', async t => {
  const data=fixture();
  data.callFeedbacks.push({expertName:'سبا یاری',reviewDate:'1405/09/05',formType:'tele',score:80,elements:{}});
  const {w,dom}=browser('public',data); t.after(()=>dom.window.close()); w.confirm=()=>true;
  await w.App.boot(); w.App.bindDateRangeUI(); await go(w,'data'); await settle();
  const $=s=>w.document.querySelector(s);
  assert.ok($('#unmatchedNames').textContent.includes('سبا یاری'));
  $('#unmatchedNames [data-sync-name]').click(); $('#syncAgent').value='1'; $('#syncSave').click();
  await settle(); await settle(); await settle();
  const agents=await w.LocalApi.get('/api/agents');
  assert.ok(agents.find(a=>a.id===1).aliases.includes('سبا یاری'));
  assert.ok(!$('#unmatchedNames').textContent.includes('سبا یاری'));
  $('#fiscalEdit').value='auto-1405-09'; $('#fiscalEdit').dispatchEvent(new w.Event('change'));
  assert.equal($('#fiscalFrom').value,'1405/08/20'); assert.equal($('#fiscalTo').value,'1405/09/19');
  $('#fiscalFrom').value='1405/08/21'; $('#fiscalSave').click();
  await settle(); await settle(); await settle();
  assert.equal((await w.LocalApi.get('/api/fiscal-months')).months.find(m=>m.id==='auto-1405-09').from,'1405/08/21');
  assert.equal(w.App.presetRange('fm:auto-1405-09').from,'1405/08/21');
});

test('bulk PDF exports one complete profile per team member in a zip', async t => {
  const {w,dom}=browser(); t.after(()=>dom.window.close()); await w.App.boot(); w.App.bindDateRangeUI(); await w.App.setDateRange({from:'1405/06/20',to:'1405/06/20'}); await go(w,'portfolio');
  const saved=[], downloads=[]; let captures=0;
  w.JSZip=class { file(name, data) { saved.push({name,data}); } async generateAsync() { return new w.Blob(['zip']); } };
  w.QCCapture.downloadPdf=async (element,name,prep,opts)=>{ assert.ok(element.textContent.includes(name)); assert.ok(element.textContent.includes('1405/08/20')); assert.ok(element.textContent.includes('1405/09/19')); assert.ok(element.textContent.includes('هیچ ریتی')); assert.equal(opts.blob,true); captures++; return {blob:new w.Blob(['pdf'])}; };
  w.URL.createObjectURL=()=> 'blob:zip'; w.URL.revokeObjectURL=()=>{};
  w.HTMLAnchorElement.prototype.click=function(){downloads.push(this.download)};
  const $=s=>w.document.querySelector(s);
  $('#bulkTeam').value='Tele Sales'; $('#bulkFiscal').value='auto-1405-09'; $('#bulkStart').click();
  for(let n=0;n<80 && $('#bulkStart').disabled;n++) await settle();
  assert.equal(captures,2); assert.equal(saved.length,2); assert.ok(saved.every(x=>x.name.endsWith('.pdf')));
  assert.equal(downloads.length,1); assert.ok(downloads[0].endsWith('.zip'));
  assert.ok($('#bulkProgress').textContent.includes('۲ کارنامه'));
});

test('bulk image ZIP reports individual failures instead of silently omitting them', async t => {
  const {w,dom}=browser(); t.after(()=>dom.window.close()); await w.App.boot(); w.App.bindDateRangeUI(); await go(w,'portfolio');
  const files=[]; let n=0;
  w.JSZip=class { file(name,data){files.push({name,data});} async generateAsync(){return new w.Blob(['zip']);} };
  w.QCCapture.imageBlob=async ()=>{if (++n===1) throw new Error('رندر ناموفق'); return new w.Blob(['png']);};
  w.URL.createObjectURL=()=> 'blob:zip'; w.URL.revokeObjectURL=()=>{}; w.HTMLAnchorElement.prototype.click=function(){};
  const $=s=>w.document.querySelector(s); $('#bulkTeam').value='Tele Sales'; $('#bulkFiscal').value='auto-1405-09'; $('#bulkFormat').value='png'; $('#bulkStart').click();
  for(let i=0;i<80 && $('#bulkStart').disabled;i++) await settle();
  assert.equal(n,2); assert.ok(files.some(x=>x.name.endsWith('.png')));
  assert.ok(files.some(x=>x.name==='خطاهای خروجی.txt' && x.data.includes('رندر ناموفق')));
  assert.ok($('#bulkProgress').textContent.includes('خطا'));
});

test('portfolio clearly distinguishes review date from the call date', async t => {
  const data=fixture(); data.callFeedbacks[0].callDate='1405/06/19';
  data.callFeedbacks[0].situationalElements={cta_and_follow_up:1};
  const {w,dom}=browser('public',data); t.after(()=>dom.window.close());
  await w.App.boot(); w.App.bindDateRangeUI(); await w.App.setDateRange({from:'1405/06/20',to:'1405/06/20'}); await go(w,'portfolio');
  w.document.querySelector('#pAll tbody tr[data-name="کارشناس الف"]').click();
  await settle();await settle();
  const text=w.document.querySelector('#pBody').textContent;
  assert.ok(text.includes('تاریخ بررسی (مبنای فیلتر)'));
  assert.ok(text.includes('تاریخ تماس'));
  assert.ok(text.includes('۱۴۰۵/۰۶/۱۹'));assert.ok(text.includes('۱۴۰۵/۰۶/۲۰'));
});

test('data center lets user explicitly reassign an existing summary to the corrected fiscal month', async t=>{
  const data=fixture();
  data.callImport={situationalFiles:[{name:'score_calc.xlsx',team:'tele',from:'1405/08/19',to:'1405/09/19',elements:[],entries:[{name:'کارشناس الف',score:84.36}]}]};
  const {w,dom}=browser('public',data); t.after(()=>dom.window.close());w.confirm=()=>true;
  await w.App.boot(); w.App.bindDateRangeUI(); await go(w,'data'); await settle();
  const $=s=>w.document.querySelector(s);
  assert.ok($('#summaryMoveSource').textContent.includes('score_calc.xlsx'));
  $('#summaryMoveSource').value='0';$('#summaryMoveTarget').value='auto-1405-09';
  $('#summaryMoveSave').click();for(let i=0;i<8;i++)await settle();
  const dataAfter=await w.LocalApi.get('/api/read-model');
  assert.equal(dataAfter.callImport.situationalFiles[0].from,'1405/08/20');
  assert.equal(dataAfter.callImport.situationalFiles[0].entries[0].score,84.36);
  assert.ok($('#summaryMoveSource').textContent.includes('1405/08/20'));
});

test('manual profile scores affect only the current individual export and recalculate weights', async t => {
  const {w,dom,workbooks}=browser(); t.after(()=>dom.window.close());
  await w.App.boot(); w.App.bindDateRangeUI();
  await go(w,'portfolio/'+encodeURIComponent('کارشناس الف'));
  const $=s=>w.document.querySelector(s), score=()=>[...w.document.querySelectorAll('#pBody .profile-score-summary strong')].map(x=>x.textContent);
  const initial=score(), before=clone(await w.LocalApi.get('/api/portfolio?ident='+encodeURIComponent('کارشناس الف')));
  for (const [key,value] of Object.entries({call:'۸۰',situational:'۰',ticket:'۶۰',social:'۱۰۰'})) $('#pManual-'+key).value=value;
  $('#pManualApply').click();
  assert.deepEqual(score(),['۶۰','۸۰','۰','۶۰','۱۰۰']);
  assert.equal($('#pBody').textContent.includes('تغییر نمره برای خروجی'),false);
  assert.equal($('#pBody').textContent.includes('هشدار موقعیتی'),false);
  let captured='';
  w.QCCapture.downloadPdf=async body=>{captured=body.textContent;return {pages:1};};
  $('#pPdf').click(); await settle();
  assert.ok(captured.includes('۶۰')); assert.equal(captured.includes('تغییر نمره برای خروجی'),false);
  $('#pXls').click();
  const wb=workbooks.at(-1).wb, rows=X.utils.sheet_to_json(wb.Sheets['خلاصه'],{header:1});
  assert.deepEqual(rows.slice(1).map(r=>r[1]),[60,80,0,60,100]);
  assert.deepEqual(clone(await w.LocalApi.get('/api/portfolio?ident='+encodeURIComponent('کارشناس الف'))),before);
  $('#pManual-ticket').value='101'; $('#pManualApply').click();
  assert.deepEqual(score(),['۶۰','۸۰','۰','۶۰','۱۰۰']);
  assert.ok($('#pManual-ticket').classList.contains('invalid'));
  $('#pManualReset').click(); assert.deepEqual(score(),initial);
  $('#pManual-call').value='0'; $('#pManualApply').click(); assert.equal(score()[1],'۰');
  $('#pReset').click(); await settle();
  await go(w,'portfolio/'+encodeURIComponent('کارشناس ب'));
  assert.equal($('#pManual-call').value,'');
  $('#pReset').click(); await settle();
  await go(w,'portfolio/'+encodeURIComponent('کارشناس بدون ریت'));
  $('#pManual-call').value='0'; $('#pManual-situational').value='100'; $('#pManualApply').click();
  assert.deepEqual(score(),['۳۵.۷۱','۰','۱۰۰','—','—']);
});
