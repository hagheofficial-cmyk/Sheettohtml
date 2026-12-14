/* data.js — مرکز داده: آپلود فایل‌های QC، وضعیت داده‌ها، بک‌اپ/بازیابی، پاک‌سازی
 *
 * یک صفحه برای همه چیز که با دیتا سر و کار دارد:
 *   ۱) نمای کلی: چقدر تیکت/سوشال/تماس روی سیستم است؟
 *   ۲) آپلود اکسل QC تیم‌ها (Telesales/اکانت/MLM) — تشخیص خودکار نوع فرم
 *   ۳) بک‌اپ کامل (همه دیتا یا بازه‌دار) → فایل JSON
 *   ۴) بازیابی از فایل بک‌اپ JSON
 *   ۵) پاک‌سازی دیتای تماس کامل یا بازه‌دار
 */
(function () {
'use strict';
const { C, $, $$, api, fa, esc, toast, emptyState, debounce, confirmDlg } = UI;

const STANDALONE = location.protocol === 'file:';

function fmtSize(n) {
  if (n < 1024) return n + ' بایت';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / (1024 * 1024)).toFixed(2) + ' MB';
}

// A summary contains monthly scores, not dated individual evaluations.
function chooseSummaryMonths(files) {
  return new Promise(resolve => {
    const months = App.fiscalOptions();
    let settled = false;
    const m = UI.modal(`${UI.modalHead('انتخاب ماه مالی فایل‌های خلاصه','fa-calendar-days')}
      <div class="modal-body"><div class="note">فایل خلاصه تاریخ ندارد. برای هر فایل ماه مالی واقعی را انتخاب کنید؛ انتخاب، تاریخ ریت‌های خام را تغییر نمی‌دهد. ورود مجدد خلاصه همان تیم و دوره، خلاصه قبلی آن دوره را جایگزین می‌کند.</div>
      ${files.map((file,i) => `<label class="field" style="display:block;margin-top:12px">${esc(file.name)}<select class="input summary-month" data-index="${i}"><option value="">ماه مالی را انتخاب کنید</option>${months.map((month,j)=>`<option value="${j}">${esc(month.name)} — ${esc(month.from)} تا ${esc(month.to)}</option>`).join('')}</select></label>`).join('')}
      <div class="note" id="summaryMonthError" hidden>برای همه فایل‌های خلاصه ماه مالی انتخاب کنید.</div></div>
      <div class="modal-foot"><button class="btn ghost" data-close>انصراف</button><button class="btn primary" id="summaryMonthConfirm">تأیید ماه مالی</button></div>`, {lg:true, onClose(){if(!settled) resolve(null);}});
    $('#summaryMonthConfirm',m).addEventListener('click',()=>{
      const selected = $$('.summary-month',m).map(select => select.value === '' ? null : months[Number(select.value)]);
      if (selected.some(month => !month)) { $('#summaryMonthError',m).hidden = false; return; }
      settled = true; m.close(); resolve(selected.map(month => ({from:month.from,to:month.to})));
    });
  });
}

async function render(root) {
  root.innerHTML = `
  <div class="page-head">
    <div class="ph-ic"><i class="fa-solid fa-database"></i></div>
    <div>
      <h2>مرکز داده</h2>
      <p>آپلود اکسل‌های QC، وضعیت داده‌های سیستم، بک‌اپ و بازیابی — همه در یک صفحه</p>
    </div>
    <div class="spacer"></div>
    <button class="btn brand" id="btnRescan"><i class="fa-solid fa-rotate"></i> تازه‌سازی</button>
  </div>

  <!-- وضعیت فعلی داده‌ها -->
  <div class="card" style="margin-bottom:16px" id="statusCard">
    <div class="card-head">
      <div class="head-icon" style="background:rgba(56,189,248,.12);color:#38bdf8"><i class="fa-solid fa-chart-column"></i></div>
      <div><h3>وضعیت فعلی داده‌ها</h3><div class="sub" id="statusRange">رکوردهای بازه‌ی انتخاب‌شده، به تفکیک تیم</div></div>
    </div>
    <div class="card-pad">
      <div class="stat-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:11px" id="statusGrid">
        <div class="loading-page" style="grid-column:1/-1"><div class="spinner"></div></div>
      </div>
      <div id="statusUndated"></div><div id="statusDiagnostics"></div>
    </div>
    <div class="table-wrap" id="statusTeams"></div>
    <div class="card-pad" id="statusFiles"></div>
  </div>

  <!-- آپلود اکسل ریت تماس -->
  <div class="card" style="margin-bottom:16px">
    <div class="card-head">
      <div class="head-icon" style="background:rgba(167,139,250,.12);color:#a78bfa"><i class="fa-solid fa-cloud-arrow-up"></i></div>
      <div>
        <h3>آپلود اکسل‌های تماس، تیکت و پیام‌رسان</h3>
        <div class="sub">اکسل‌های QC Telesales / اکانت / MLM را اینجا رها کن — نوع فرم خودکار تشخیص داده می‌شود.</div>
      </div>
    </div>
    <div class="card-pad" style="display:flex;flex-direction:column;gap:12px">
      <div id="dropZone" style="border:2px dashed rgba(167,139,250,.35);border-radius:12px;padding:28px;text-align:center;color:var(--muted);font-size:13px;transition:.2s;cursor:pointer">
        <i class="fa-solid fa-cloud-arrow-up" style="font-size:30px;color:#a78bfa;display:block;margin-bottom:10px"></i>
        فایل‌های اکسل QC را اینجا رها کن یا <b style="color:#a78bfa">کلیک کن برای انتخاب</b>
        <div style="font-size:11px;margin-top:6px;color:var(--muted)">می‌توانی چند فایل را هم‌زمان انتخاب کنی (Ctrl + کلیک)</div>
      </div>
      <input type="file" id="qInp" accept=".xlsx,.xls,.csv" multiple hidden>
      <div id="upResult" style="display:none;font-size:12px;padding:9px 12px;border-radius:9px"></div>
      ${!STANDALONE ? `
      <div class="note" style="margin:0">
        <i class="fa-solid fa-circle-info"></i>
        <span><b>روش دوم (بدون آپلود):</b> فایل‌ها را مستقیم در پوشه‌ی <code style="direction:ltr">crm-qc/data/calls/</code> بگذار — سرور هر ۱۵ ثانیه خودکار جارو می‌کند.</span>
      </div>` : ''}
      <div class="note" style="margin:0">برای به‌روزرسانی فایل هم‌نام، در پنجره تأیید «جایگزینی» را انتخاب کنید؛ افزودن، ردیف‌های قبلی را تغییر نمی‌دهد. برای هر فایل خلاصه score_calc بدون تاریخ، هنگام ورود ماه مالی واقعی آن را انتخاب کنید. فایل‌های ارزیابی تیکت و پیام‌رسان نیز از شیت Evaluations خوانده می‌شوند؛ ردیف بدون نام یا نمره معتبر و پیام‌رسان نامعتبر وارد نمی‌شود؛ ردیف بدون تاریخ بررسی در همه تاریخ‌ها حفظ و برای اصلاح علامت‌گذاری می‌شود.</div>
      <div class="field"><label>تیم مقصد برای نام‌های ثبت‌نشده (اختیاری)</label><select class="input" id="importTeam"><option value="">بر اساس مدیریت کارشناسان؛ بدون انتساب حدسی</option>${(App.state.teams||[]).map(team=>`<option value="${esc(team)}">${esc(QCParse.displayTeam(team))}</option>`).join('')}</select><small style="color:var(--muted)">فقط نام‌های ثبت‌نشده به این تیم منتسب می‌شوند؛ تیم کارشناسان شناخته‌شده از مدیریت خوانده می‌شود.</small></div>
      <div class="note"><b>اصلاح تاریخ تیکت و پیام‌رسان قبلی:</b> اگر تیکت در فایل هست ولی در بازه دیده نمی‌شود، فایل اصلی تیکت را انتخاب کنید. پیش‌نمایش فقط تاریخ بررسی یا ارزیابی رکوردهای دارای تطبیق یکتا را مقایسه می‌کند؛ نمره و داده‌های دیگر تغییر نمی‌کنند. ابتدا بک‌آپ کامل بگیرید.
      <div style="margin-top:8px"><button type="button" class="btn soft" id="auditTicketDates">بررسی تاریخ تیکت‌ها از فایل اصلی</button><input type="file" id="ticketDateSource" accept=".xlsx,.xls" hidden>
      <button type="button" class="btn soft" id="auditSocialDates">بررسی تاریخ پیام‌رسان از فایل اصلی</button><input type="file" id="socialDateSource" accept=".xlsx,.xls" hidden></div></div>
      <div id="filesList" style="font-size:12px"></div>
    </div>
  </div>

  <div class="card" style="margin-bottom:16px"><div class="card-head"><div><h3>هماهنگ‌سازی نام کارشناسان</h3><div class="sub">نام‌های شناخته‌نشده در بازه انتخابی را با تأیید خود به کارشناس صحیح متصل کنید.</div></div></div>
    <div class="card-pad" style="display:grid;gap:10px"><div id="unmatchedNames"></div>
      <label>نام موجود در فایل <input class="input" id="syncName" placeholder="مثلاً سبا یاری"></label>
      <label>کارشناس مقصد <select class="input" id="syncAgent"></select></label>
      <button class="btn brand" id="syncSave">ثبت نام مستعار و هماهنگ‌سازی</button>
      <label>نام مستعار ثبت‌شده برای مقصد <select class="input" id="syncExisting"><option value="">انتخاب نام مستعار</option></select></label><button class="btn soft" id="syncRemove">حذف اتصال انتخاب‌شده</button>
      <small>این اتصال بدون حذف فایل‌ها در گزارش‌ها و ورودهای بعدی اعمال می‌شود. حذف اتصال نام‌های استانداردشده هنگام ورود قبلی را بازنمی‌گرداند؛ برای برگشت کامل ممکن است ورود مجدد فایل لازم شود. اگر هر دو نام قبلاً کارشناس مستقل ثبت شده‌اند، برای جلوگیری از ادغام اشتباه ابتدا تداخل را در مدیریت کارشناسان بررسی کنید.</small>
    </div></div>
  <div class="card" style="margin-bottom:16px"><div class="card-head"><div><h3>ویرایش ماه مالی</h3><div class="sub">بازه پیش‌فرض از روز ۲۰ ماه قبل تا روز ۱۹ ماه نام‌گذاری‌شده است.</div></div></div>
    <div class="card-pad" style="display:grid;gap:10px"><label>ماه مالی <select class="input" id="fiscalEdit"></select></label>
    <label>از تاریخ <input class="input" id="fiscalFrom" dir="ltr" placeholder="1405/08/20"></label>
    <label>تا تاریخ <input class="input" id="fiscalTo" dir="ltr" placeholder="1405/09/19"></label>
    <button class="btn brand" id="fiscalSave">ذخیره بازه ماه مالی</button>
    <small>هر دو روز ابتدا و انتها حساب می‌شوند؛ دوره‌های پیش‌فرض هم‌پوشانی ندارند. بازه‌های ویرایش‌شده قبلی خودکار تغییر نمی‌کنند. تغییر بازه داده‌ها را حذف نمی‌کند. خلاصه موقعیتی باید برای بازه جدید دوباره ثبت شود.</small></div></div>

  <div class="card" style="margin-bottom:16px"><div class="card-head"><div><h3>تعیین ماه مالی خلاصه موقعیتی ثبت‌شده</h3><div class="sub">اگر بازه ماه مالی عوض شده، بدون آپلود مجدد می‌توانید انتساب خلاصه ثبت‌شده را با تأیید خود اصلاح کنید.</div></div></div>
    <div class="card-pad" style="display:grid;gap:10px">
      <div class="note">خلاصه score_calc تاریخ ندارد. فقط زمانی تغییر دهید که مطمئنید فایل متعلق به دوره مقصد است؛ سیستم تاریخ واقعی فایل را حدس نمی‌زند. نمره‌های فایل، ریت‌های خام و داده‌های دیگر تغییر نمی‌کنند.</div>
      <label>خلاصه ثبت‌شده <select class="input" id="summaryMoveSource"><option value="">در حال دریافت…</option></select></label>
      <label>ماه مالی مقصد <select class="input" id="summaryMoveTarget"><option value="">انتخاب ماه مالی</option></select></label>
      <button class="btn brand" id="summaryMoveSave">تغییر ماه مالی خلاصه</button><div id="summaryMoveStatus"></div>
    </div></div>

  <!-- بک‌اپ و بازیابی -->
  <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,430px),1fr));margin-bottom:16px">
    <div class="card">
      <div class="card-head">
        <div class="head-icon" style="background:rgba(52,211,153,.12);color:#34d399"><i class="fa-solid fa-file-import"></i></div>
        <div><h3>بک‌اپ کامل سامانه</h3><div class="sub">دانلود همه دیتا (تیکت، سوشال، تماس، کارشناس‌ها، تنظیمات) به‌صورت فایل JSON</div></div>
      </div>
      <div class="card-pad" style="display:flex;flex-direction:column;gap:12px">
        <div class="form-grid" style="grid-template-columns:1fr 1fr;gap:10px">
          <div class="field"><label>از تاریخ (اختیاری)</label>
            <div class="date-f"><input class="input" id="bupFrom" dir="ltr" style="text-align:right;padding-left:34px" inputmode="numeric" placeholder="۱۴۰۵/۰۱/۰۱">
              <button type="button" class="cal-btn" id="bupFromBtn" title="از تقویم"><i class="fa-regular fa-calendar"></i></button></div>
          </div>
          <div class="field"><label>تا تاریخ (اختیاری)</label>
            <div class="date-f"><input class="input" id="bupTo" dir="ltr" style="text-align:right;padding-left:34px" inputmode="numeric" placeholder="۱۴۰۵/۱۲/۲۹">
              <button type="button" class="cal-btn" id="bupToBtn" title="از تقویم"><i class="fa-regular fa-calendar"></i></button></div>
          </div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><input class="input" id="backupYear" inputmode="numeric" dir="ltr" style="width:90px" value="${C.todayJalali().jy}" aria-label="سال بک اپ">
          <select class="input" id="backupMonth" style="width:125px" aria-label="ماه بک اپ">${C.MONTHS_FA.map((name,index)=>`<option value="${index+1}" ${index+1===C.todayJalali().jm?'selected':''}>${name}</option>`).join('')}</select>
          <button class="btn soft" id="backupMonthSet">انتخاب کل ماه</button><button class="btn ghost" id="backupUseGlobal">استفاده از بازه گزارش</button></div>
        <div class="note" style="margin:0"><i class="fa-solid fa-circle-info"></i> اگر تاریخ نزنی، کل دیتا دانلود می‌شود. با تاریخ فقط رکوردهای آن بازه.</div>
        <div style="display:flex;gap:9px;flex-wrap:wrap">
          <button class="btn success-soft" id="btnBackup"><i class="fa-solid fa-floppy-disk"></i> دانلود فایل بک‌اپ</button>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div class="head-icon" style="background:rgba(251,191,36,.12);color:#fbbf24"><i class="fa-solid fa-file-export"></i></div>
        <div><h3>بازیابی / ایمپورت دیتا</h3><div class="sub">فایل بک‌اپ JSON که قبلاً از همین‌جا دانلود کردی</div></div>
      </div>
      <div class="card-pad" style="display:flex;flex-direction:column;gap:12px">
        <div class="note" style="margin:0">
          <i class="fa-solid fa-circle-info"></i>
          <span>فایل <b>بک‌اپ کامل</b> سامانه را انتخاب کنید — کل دیتای مرکز (تیکت، سوشال، ریت تماس) با آن جایگزین یا ادغام می‌شود.</span>
        </div>
        <button class="btn soft" id="btnRestoreSel"><i class="fa-solid fa-file-arrow-up" style="color:#14b8a6"></i> انتخاب فایل بازیابی…</button>
        <input type="file" id="restoreInp" accept=".json,application/json" hidden>
        <div id="restoreResult" style="display:none;font-size:12px;padding:9px 12px;border-radius:9px"></div>
      </div>
    </div>
  </div>

  <!-- پاک‌سازی داده‌ها -->
  <div class="card" style="margin-bottom:0">
    <div class="card-head">
      <div class="head-icon" style="background:rgba(248,113,113,.12);color:#f87171"><i class="fa-solid fa-trash-can"></i></div>
      <div><h3>پاک‌سازی داده‌ها</h3><div class="sub">پاک کردن فایل‌های آپلودی (تماس) — بر اساس بازه یا کامل</div></div>
    </div>
    <div class="card-pad" style="display:flex;flex-direction:column;gap:12px">
      <div class="form-grid" style="grid-template-columns:1fr 1fr;gap:10px">
        <div class="field"><label>از تاریخ (اختیاری)</label>
          <div class="date-f"><input class="input" id="clrFrom" dir="ltr" style="text-align:right;padding-left:34px" inputmode="numeric" placeholder="۱۴۰۵/۰۷/۰۱">
            <button type="button" class="cal-btn" id="clrFromBtn" title="از تقویم"><i class="fa-regular fa-calendar"></i></button></div>
        </div>
        <div class="field"><label>تا تاریخ (اختیاری)</label>
          <div class="date-f"><input class="input" id="clrTo" dir="ltr" style="text-align:right;padding-left:34px" inputmode="numeric" placeholder="۱۴۰۵/۰۸/۳۰">
            <button type="button" class="cal-btn" id="clrToBtn" title="از تقویم"><i class="fa-regular fa-calendar"></i></button></div>
        </div>
      </div>
      <div class="note" style="margin:0"><i class="fa-solid fa-circle-info"></i> اگر تاریخ نزنی، کل دیتای تماس پاک می‌شود.</div>
      <div style="display:flex;gap:9px;flex-wrap:wrap">
        <button class="btn danger-soft" id="btnClearCalls"><i class="fa-solid fa-trash-can"></i> پاک کردن تاریخی دیتای تماس</button>
        <button class="btn danger-soft" id="btnClearCallsAll"><i class="fa-solid fa-ban"></i> پاک کردن کامل دیتای تماس</button>
      </div>
    </div>
  </div>
  `;

  function fillFiscal() {
    const select = $('#fiscalEdit',root), old = select.value;
    select.innerHTML = (App.fiscalOptions() || []).slice().reverse().map(m => `<option value="${esc(m.id)}">${esc(m.name)} — ${esc(m.from)} تا ${esc(m.to)}</option>`).join('');
    if (old && [...select.options].some(o => o.value === old)) select.value = old;
    else { const cur = window.QCFiscal.currentMonth(App.fiscalOptions()); if (cur) select.value = cur.id; }
    const month = (App.fiscalOptions() || []).find(m => m.id === select.value);
    $('#fiscalFrom',root).value = month ? month.from : ''; $('#fiscalTo',root).value = month ? month.to : '';
  }
  $('#fiscalEdit',root).addEventListener('change', fillFiscal);
  $('#fiscalSave',root).addEventListener('click', async () => {
    const id = $('#fiscalEdit',root).value, selected = (App.fiscalOptions() || []).find(m => m.id === id);
    const from = $('#fiscalFrom',root).value.trim(), to = $('#fiscalTo',root).value.trim();
    const err = window.QCReports.validateRange({from,to});
    if (!selected || !from || !to || err) { toast.error(err || 'هر دو تاریخ ماه مالی الزامی است'); return; }
    try {
      const stored = await api.get('/api/fiscal-months');
      const months = (stored.months || []).filter(m => m.id !== id).concat([{...selected,from,to}]);
      await api.put('/api/fiscal-months', {months}); await App.boot(); fillFiscal(); fillSummaryTargets();
      if (window.QCFiscal.isFiscalPreset(App.dateRange.preset)) await App.setDateRange(App.presetRange(App.dateRange.preset));
      toast.success('بازه ماه مالی ذخیره شد'); await loadStatus();
    } catch (e) { toast.error(e.message); }
  });
  let summaryMoveFiles = [];
  function fillSummaryTargets() {
    $('#summaryMoveTarget',root).innerHTML='<option value="">انتخاب ماه مالی</option>' + App.fiscalOptions().map(m=>`<option value="${esc(m.id)}">${esc(m.name)} — ${esc(m.from)} تا ${esc(m.to)}</option>`).join('');
  }
  async function loadSummaryMove() {
    try {
      const data=await api.getExact('/api/read-model'); if(!root.isConnected)return;
      summaryMoveFiles=((data.callImport || {}).situationalFiles || []).slice();
      $('#summaryMoveSource',root).innerHTML='<option value="">انتخاب خلاصه</option>'+summaryMoveFiles.map((f,i)=>`<option value="${i}">${esc(f.name || 'بدون نام')} — ${esc(f.team)} — ${esc(f.from)} تا ${esc(f.to)} (${fa((f.entries||[]).length)} کارشناس)</option>`).join('');
      $('#summaryMoveStatus',root).textContent=summaryMoveFiles.length ? '' : 'خلاصه موقعیتی ثبت‌شده‌ای یافت نشد.';
    } catch(e) { if(root.isConnected) $('#summaryMoveStatus',root).textContent='خطا در دریافت خلاصه‌ها: '+e.message; }
  }
  fillSummaryTargets();
  $('#summaryMoveSave',root).addEventListener('click',async()=>{
    const value=$('#summaryMoveSource',root).value, source=value==='' ? null : summaryMoveFiles[Number(value)];
    const target=App.fiscalOptions().find(m=>m.id===$('#summaryMoveTarget',root).value);
    if(!source || !target){toast.error('خلاصه و ماه مالی مقصد را انتخاب کنید');return;}
    if(!window.confirm('خلاصه «'+source.name+'» تیم '+source.team+' از بازه '+source.from+' تا '+source.to+' به «'+target.name+'» ('+target.from+' تا '+target.to+') منتقل شود؟ فقط در صورت اطمینان از دوره واقعی فایل تأیید کنید.'))return;
    try {
      const result=await api.post('/api/calls/files',{mode:'reassign-situational',source:{name:source.name,team:source.team,from:source.from,to:source.to},target:{from:target.from,to:target.to}});
      toast.success('بازه خلاصه موقعیتی اصلاح شد؛ '+fa(result.count)+' کارشناس');
      await loadSummaryMove(); await loadStatus(); App.refreshCounts(true);
    } catch(e) { toast.error(e.message); }
  });
  let syncAgents = [];
  function fillAliases() {
    const a = syncAgents.find(a => String(a.id) === $('#syncAgent',root).value);
    $('#syncExisting',root).innerHTML = '<option value="">انتخاب نام مستعار</option>' + ((a && a.aliases) || []).map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
  }
  $('#syncAgent',root).addEventListener('change', fillAliases);
  $('#syncRemove',root).addEventListener('click', async () => {
    const id = $('#syncAgent',root).value, name = $('#syncExisting',root).value;
    if (!id || !name) { toast.error('کارشناس و نام مستعار را انتخاب کنید'); return; }
    if (!window.confirm('اتصال «' + name + '» حذف شود؟ داده‌ها پاک نمی‌شوند.')) return;
    try {
      const agents = await api.get('/api/agents'), a = agents.find(x => String(x.id) === id);
      if (!a) throw new Error('کارشناس یافت نشد');
      await api.put('/api/agents/' + id, {aliases:(a.aliases || []).filter(n => n !== name)});
      await App.boot(); await loadStatus(); toast.success('اتصال حذف شد');
    } catch (e) { toast.error(e.message); }
  });
  $('#syncSave',root).addEventListener('click', async () => {
    const name = $('#syncName',root).value.trim(), id = $('#syncAgent',root).value;
    if (!name || !id) { toast.error('نام فایل و کارشناس مقصد را انتخاب کنید'); return; }
    try {
      const agents = await api.get('/api/agents'), agent = agents.find(a => String(a.id) === id);
      if (!agent) throw new Error('کارشناس مقصد پیدا نشد');
      if (!window.confirm('آیا «' + name + '» همان «' + agent.name + '» است؟ این اتصال روی گزارش‌ها و فایل‌های بعدی اثر می‌گذارد.')) return;
      await api.put('/api/agents/' + id, {aliases: (agent.aliases || []).concat(name)});
      $('#syncName',root).value = ''; await App.boot(); await loadStatus(); toast.success('نام مستعار ثبت شد');
    } catch (e) { toast.error(e.message); }
  });
  fillFiscal();

  /* ------- وضعیت کلی داده‌ها ------- */
  const grid = $('#statusGrid', root), teamTable = $('#statusTeams', root);
  let statusId = 0;
  async function loadStatus() {
    const request = ++statusId;
    if (!grid.isConnected) return;
    try {
      const [b, cm] = await Promise.all([api.get('/api/bootstrap'), api.get('/api/data/status')]);
      if (request !== statusId || !grid.isConnected) return;
      const callCounts = cm.byForm;
      $('#statusRange').textContent = App.dateRangeLabel() + ' · مبنا: تاریخ بررسی فرم';
      grid.innerHTML = `
        ${stat('تیکت‌های ارزیابی', fa(cm.tickets), '#38bdf8')}
        ${stat('سوشال‌های ارزیابی', fa(cm.socials), '#a78bfa')}
        ${stat('کارشناسان فعال', fa(b.agents.length), '#34d399')}
        ${stat('کارشناسان QC', fa(b.qcAgents.length), '#fbbf24')}
        ${stat('ریت‌های تماس', fa(cm.calls), 'var(--ink)')}
        ${stat('تیم‌ها', fa(cm.byTeam.length), '#ff7a59')}
      ` + (callCounts ? `
        <div style="grid-column:1/-1;background:var(--panel-soft);border-radius:10px;padding:10px 14px;display:flex;gap:14px;flex-wrap:wrap;font-size:12px">
          <span style="color:var(--muted)">تماس‌ها به تفکیک فرم:</span>
          <span>Telesales <b>${fa(callCounts.tele || 0)}</b></span>
          <span>اکانت <b>${fa(callCounts.account || 0)}</b></span>
          <span>MLM <b>${fa(callCounts.mlm || 0)}</b></span>
        </div>` : '');
      const teamMonths = cm.byTeamMonth || [];
      teamTable.innerHTML = `<div class="note">شمارش بر اساس تاریخ بررسی و بازه انتخابی است. دوره‌های پیش‌فرض از روز ۲۰ تا ۱۹ هستند؛ دوره‌های ویرایش‌شده ممکن است هم‌پوشانی داشته باشند.</div><table class="tbl"><thead><tr><th>تیم</th><th>تعداد ریت تیکت</th><th>تعداد ریت سوشال</th><th>تعداد ریت تماس</th><th>مجموع ریت‌ها</th><th>ماه مالی</th><th>خلاصه موقعیتی (کارشناس)</th></tr></thead>
        <tbody>${teamMonths.map((t) => `<tr><td><span class="tag-team">${esc(t.team)}</span></td>
          <td>${fa(t.ticketCount)}</td><td>${fa(t.socialCount)}</td><td>${fa(t.callCount)}</td><td><b>${fa(t.totalCount)}</b></td><td>${esc(t.month)}${t.from && t.to ? `<div class="cell-sub" dir="ltr">${fa(t.from)} — ${fa(t.to)}</div>` : ''}</td><td>${fa(t.situationalCount || 0)}</td></tr>`).join('') || '<tr><td colspan="7">داده‌ای در بازه انتخابی وجود ندارد.</td></tr>'}</tbody></table>`;
      const sourceTypes = {ticket:'تیکت',social:'پیام‌رسان / سوشال',call:'ریت المان ثابت تماس',situational:'خلاصه المان موقعیتی'};
      const files = cm.sourceFiles || [];
      $('#statusFiles',root).innerHTML = `<h4>فایل‌های داده شناسایی‌شده در بازه</h4><div class="sub">فقط فایل‌هایی که رکورد یا خلاصه ذخیره‌شده در بازه دارند؛ رکوردهای بدون نام منبع در این فهرست نمی‌آیند.</div>` +
        (files.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>نام فایل</th><th>نوع داده</th><th>تیم / فرم</th><th>ماه مالی</th><th>تعداد در بازه</th></tr></thead><tbody>${files.map(f => `<tr><td dir="ltr">${esc(f.name)}</td><td>${esc(sourceTypes[f.type] || f.type)}</td><td>${esc(QCParse.displayTeam(f.team))}</td><td>${esc((f.months || []).join('، ') || '—')}</td><td>${fa(f.count)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="note">فایل منبع ثبت‌شده‌ای برای این بازه پیدا نشد.</div>');
      $('#statusDiagnostics',root).innerHTML = diagnosticsHTML(cm.diagnostics);
      const missing = cm.unmatchedNames || [];
      $('#unmatchedNames',root).innerHTML = missing.length ? '<b>نام‌های نیازمند بررسی:</b> ' + missing.map(x => `<button type="button" class="btn soft sm" data-sync-name="${esc(x.name)}">${esc(x.name)} (${fa(x.count)} · ${esc(x.sources.join('، '))})</button>`).join(' ') : 'نام ناشناخته‌ای در داده‌های بازه انتخاب‌شده یافت نشد.';
      $('#unmatchedNames',root).querySelectorAll('[data-sync-name]').forEach(el => el.addEventListener('click', () => { $('#syncName',root).value = el.dataset.syncName; }));
      const selected = $('#syncAgent',root).value;
      syncAgents = b.agents || [];
      $('#syncAgent',root).innerHTML = '<option value="">انتخاب کارشناس</option>' + (b.agents||[]).map(a => `<option value="${esc(a.id)}">${esc(a.name)} — ${esc(a.team)}</option>`).join('');
      $('#syncAgent',root).value = selected; fillAliases();
      const undated = cm.undated.tickets + cm.undated.socials + cm.undated.calls;
      $('#statusUndated').innerHTML = undated ? `<div class="note" style="margin:12px 0 0"><i class="fa-solid fa-circle-info"></i>
        ${fa(undated)} رکورد بدون تاریخ بررسی معتبر در سامانه وجود دارد (تیکت: ${fa(cm.undated.tickets)}، سوشال: ${fa(cm.undated.socials)}، تماس: ${fa(cm.undated.calls)}).
        این رکوردها در «همه تاریخ‌ها» دیده می‌شوند؛ به روز دلخواه نسبت داده نمی‌شوند.</div>` : '';
    } catch (e) {
      if (request !== statusId || !grid.isConnected) return;
      teamTable.innerHTML = '';
      grid.innerHTML = `<div class="empty" style="grid-column:1/-1"><i class="fa-solid fa-triangle-exclamation"></i> خطا: ${esc(e.message)}</div>`;
    }
  }
  function diagnosticsHTML(d) {
    if(!d || !(d.unknownExperts.length||d.teamConflicts.length||d.ambiguous))return '';
    return `<div class="diagnostics"><h4><i class="fa-solid fa-triangle-exclamation"></i> بررسی انتساب کارشناسان به تیم</h4>
      ${d.unknownExperts.length?`<p>${fa(d.unknownExperts.reduce((n,x)=>n+x.count,0))} ریت متعلق به نام‌هایی است که در مدیریت ثبت نشده‌اند. نوع فرم MLM به‌تنهایی تیم قطعیِ شخص نیست؛ اگر تیم مقصد مشخص نشده باشد «بدون تیم» می‌ماند.</p><ul>${d.unknownExperts.map(x=>`<li>${esc(x.name)} — ${fa(x.count)} ریت (${x.forms.map(f=>({tele:'Telesales',account:'Account',mlm:'MLM / BNPL'})[f]||f).join(' / ')})</li>`).join('')}</ul>`:''}
      ${d.teamConflicts.length?`<p>نوع فرم با تیم فعلی این کارشناسان متفاوت است؛ تیم مدیریت بدون تأیید شما عوض نمی‌شود:</p><ul>${d.teamConflicts.map(x=>`<li>${esc(x.name)} — تیم فعلی ${esc(QCParse.displayTeam(x.team))}، فرم ${esc(x.form)}؛ ${fa(x.count)} ریت</li>`).join('')}</ul>`:''}
      ${d.ambiguous?`<p>${fa(d.ambiguous)} تطبیق نام مبهم است و به شخص حدسی منتسب نشده.</p>`:''}<a class="btn soft sm" href="#/agents">بررسی و اصلاح مدیریت کارشناسان</a></div>`;
  }
  function stat(label, val, color) {
    return `<div style="background:var(--panel-soft);border:1px solid var(--line-soft);border-radius:10px;padding:13px 15px">
      <div style="font-size:11px;color:var(--muted);margin-bottom:5px">${label}</div>
      <div style="font-size:22px;font-weight:800;color:${color}">${val}</div></div>`;
  }

  /* ------- آپلود اکسل QC ------- */
  async function ingest(files) {
    const arr = [...files].filter((f) => /\.(xlsx|xls|csv)$/i.test(f.name));
    if (!arr.length) { toast.info('فقط فایل‌های .xlsx / .xls / .csv پذیرفته می‌شود'); return; }
    if (typeof XLSX === 'undefined') { toast.error('کتابخانه‌ی اکسل بارگذاری نشده — از سرور استفاده کنید'); return; }

    const resEl = $('#upResult');
    resEl.style.display = '';
    resEl.style.background = 'rgba(56,189,248,.08)'; resEl.style.color = '#38bdf8';
    resEl.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> در حال خواندن ${fa(arr.length)} فایل…`;

    const payload = [], errs = [];
    for (const f of arr) {
      try {
        const buf = await f.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        let ws = wb.Sheets[wb.SheetNames[0]], range = 0, kind = '';
        if (wb.Sheets.Evaluations) {
          const candidate = wb.Sheets.Evaluations;
          const grid = XLSX.utils.sheet_to_json(candidate, {header:1, defval:''});
          const h = grid.findIndex(row => row.includes('نام کارشناس') && row.includes('نمره نهایی') && row.includes('تیم کارشناس'));
          if (h >= 0) { ws = candidate; range = h; kind = grid[h].includes('وضعیت ارزیابی') ? 'social' : grid[h].includes('کد یکتای تیکت') ? 'ticket' : ''; }
        }
        let rows = XLSX.utils.sheet_to_json(ws, {range});
        // Empty formula-filled rows in evaluation workbooks need not cross google.script.run.
        if (kind === 'social') rows = rows.filter(r => r['نام کارشناس'] && String(r['وضعیت ارزیابی'] || '').trim() === 'معتبر');
        if (kind === 'ticket') rows = rows.filter(r => r['نام کارشناس']);
        if (!rows.length) { errs.push(f.name + ' (خالی)'); continue; }
        const parsedSummary = !kind && QCParse.parseSituationalSummary(rows);
        const detected = kind || (parsedSummary ? 'situational' : (QCParse.formTypeOfFileName(f.name) || QCParse.sniffFormType(rows, App.state.settings.callCriteria)));
        const labels = {ticket:'تیکت',social:'پیام‌رسان / سوشال',situational:'خلاصه المان موقعیتی',tele:'ریت المان ثابت تماس — Telesales',account:'ریت المان ثابت تماس — اکانت',mlm:'ریت المان ثابت تماس — MLM'};
        payload.push({ name: f.name, rows, kind, previewType:labels[detected] || 'نوع نامشخص (نیاز به بررسی)' });
      } catch (e) { errs.push(f.name + ' (' + e.message + ')'); }
    }
    if (!payload.length) {
      resEl.style.background = 'rgba(248,113,113,.08)'; resEl.style.color = '#f87171';
      resEl.innerHTML = `<i class="fa-solid fa-circle-xmark"></i> هیچ فایلی خوانده نشد — ${esc(errs.join('، '))}`;
      return;
    }
    if(!root.isConnected)return;
    const summaries = payload.filter(f => f.previewType === 'خلاصه المان موقعیتی');
    if (summaries.length) {
      const ranges = await chooseSummaryMonths(summaries);
      if (!ranges || !root.isConnected) { resEl.innerHTML='ورود فایل لغو شد؛ داده‌ای تغییر نکرد.'; return; }
      summaries.forEach((file,i) => { file.summaryRange = ranges[i]; });
    }
    const summaryWarning = summaries.length ? ' خلاصه‌های موقعیتی برای دوره‌های انتخاب‌شده ثبت می‌شوند و خلاصه قبلی همان تیم و دوره را جایگزین می‌کنند.' : '';
    const mode = await UI.confirmImport('ورود اکسل ریت', payload.map(f=>f.name+' — '+f.previewType+' — '+f.rows.length+' ردیف'+(f.summaryRange ? ' — '+f.summaryRange.from+' تا '+f.summaryRange.to : '')).join(' | ') + summaryWarning, 'در حالت جایگزینی، فقط ردیف‌های فایل هم‌نام جایگزین می‌شوند؛ سایر منابع محفوظ‌اند.');
    if(!mode){resEl.innerHTML='ورود فایل لغو شد؛ داده‌ای تغییر نکرد.';return;}
    try {
      const r = await api.post('/api/calls/files', { files: payload, mode, team: $('#importTeam',root).value });
      if(!root.isConnected)return;
      const okF = (r.results || []).filter((x) => x.ok);
      const badF = (r.results || []).filter((x) => !x.ok);
      const formFa = { tele: 'ریت المان ثابت تماس — Telesales', account: 'ریت المان ثابت تماس — اکانت', mlm: 'ریت المان ثابت تماس — MLM', situational:'خلاصه المان موقعیتی', ticket:'تیکت', social:'پیام‌رسان / سوشال' };
      resEl.style.background = okF.length ? 'rgba(52,211,153,.08)' : 'rgba(248,113,113,.08)'; resEl.style.color = okF.length ? '#34d399' : '#f87171';
      resEl.innerHTML = okF.length ? `<i class="fa-solid fa-circle-check"></i> آپلود موفق: ` +
        okF.map((x) => `${esc(x.name)} → ${fa(x.count)} ردیف ${formFa[x.type] || x.type}`).join(' | ') : 'هیچ فایلی وارد نشد.';
      if (badF.length || errs.length) {
        resEl.innerHTML += `<div style="margin-top:7px;color:#fbbf24;font-size:11px"><i class="fa-solid fa-triangle-exclamation"></i> نادیده‌گرفته: ${esc([...badF.map((x) => x.name+' — '+((payload.find(f=>f.name===x.name)||{}).previewType || 'نوع نامشخص')+' ('+(x.reason||'نامعتبر')+')'), ...errs].join('، '))}</div>`;
      }
      const added=okF.reduce((n,x)=>n+(x.changes?x.changes.added:x.count),0), duplicates=okF.reduce((n,x)=>n+(x.changes?x.changes.duplicates:0),0);
      if (okF.length) toast.success(fa(added)+' ردیف وارد شد؛ '+fa(duplicates)+' ردیف تکراری دوباره شمرده نشد');
      else toast.error('هیچ فایلی وارد نشد؛ علت را در پیام بالا بررسی کنید.');
      loadStatus(); loadSummaryMove(); App.refreshCounts(true);
      if (!STANDALONE) loadFiles();
    } catch (e) {
      resEl.style.background = 'rgba(248,113,113,.08)'; resEl.style.color = '#f87171';
      resEl.innerHTML = `<i class="fa-solid fa-circle-xmark"></i> خطا در آپلود: ${esc(e.message)}`;
    }
  }

  const drop = $('#dropZone');
  function bindDateAudit(kind, button, input) {
  $(button,root).addEventListener('click', () => $(input,root).click());
  $(input,root).addEventListener('change', async event => {
    const file=event.target.files && event.target.files[0]; event.target.value=''; if(!file)return;
    try {
      const book=XLSX.read(await file.arrayBuffer(), {type:'array'}), sheet=book.Sheets.Evaluations;
      if(!sheet) throw new Error('شیت Evaluations در فایل ارزیابی پیدا نشد');
      const grid=XLSX.utils.sheet_to_json(sheet,{header:1,defval:''});
      const range=grid.findIndex(row=>row.includes('نام کارشناس') && row.includes('نمره نهایی') && (kind==='ticket' ? row.includes('کد یکتای تیکت') && row.includes('تاریخ بررسی') : row.includes('تاریخ ارزیابی') && row.includes('وضعیت ارزیابی')));
      if(range<0) throw new Error('ستون‌های ضروری فایل ارزیابی پیدا نشد');
      const rows=XLSX.utils.sheet_to_json(sheet,{range}).filter(row=>row['نام کارشناس'] && (kind==='ticket' || String(row['وضعیت ارزیابی']||'').trim()==='معتبر'));
      const files=[{name:file.name,kind,rows}];
      const audit=await api.post('/api/calls/files',{files,mode:'audit-'+kind+'-dates'});
      if(!root.isConnected)return;
      const m=UI.modal(`${UI.modalHead('پیش‌نمایش اصلاح تاریخ '+(kind==='ticket'?'تیکت':'پیام‌رسان'),'fa-calendar-check')}<div class="modal-body">
        <div class="note">${kind==='ticket'?'فقط تاریخ بررسی تیکت‌های یکتا بر اساس نام کارشناس و کد تیکت اصلاح می‌شود.':'فقط تاریخ ارزیابی موارد یکتا بر اساس کارشناس، QC، پیام‌رسان و ساعت دریافت و پاسخ اصلاح می‌شود.'} نمره و سایر اطلاعات دست نمی‌خورد. این عملیات رکورد گمشده را اضافه نمی‌کند.</div>
        <p>نیازمند اصلاح: <b>${fa(audit.changes.length)}</b> · بدون تغییر: ${fa(audit.unchanged)} · موجود نبودن در سیستم: ${fa(audit.missing)} · تطبیق مبهم: ${fa(audit.ambiguous)} · بدون تاریخ معتبر: ${fa(audit.invalid)} · بدون شناسه قابل تطبیق: ${fa(audit.withoutIdentity)}</p>
        <div style="max-height:230px;overflow:auto">${audit.changes.length ? audit.changes.map(c=>`<div>${esc(c.name)} — ${esc(c.code)}: ${esc(c.from || 'بدون تاریخ')} ← ${esc(c.to)}</div>`).join('') : 'تاریخ متفاوتی برای اصلاح یکتا پیدا نشد.'}</div>
        <label style="display:block;margin-top:12px"><input type="checkbox" id="dateAuditBackup"> بک‌آپ کامل گرفته‌ام و فایل انتخابی را منبع صحیح می‌دانم.</label>
        </div><div class="modal-foot"><button class="btn ghost" data-close>انصراف</button><button class="btn primary" id="applyTicketDates" disabled>اصلاح تاریخ‌های تأییدشده</button></div>`,{lg:true});
      const check=$('#dateAuditBackup',m),apply=$('#applyTicketDates',m);
      check.addEventListener('change',()=>{apply.disabled=!check.checked || !audit.changes.length;});
      apply.addEventListener('click',async()=>{ apply.disabled=true;
        try {const done=await api.post('/api/calls/files',{files,mode:'repair-'+kind+'-dates',expected:audit.changes}); m.close();
          toast.success(fa(done.changed)+' تاریخ اصلاح شد؛ '+fa(done.stale)+' مورد تغییرکرده یا نامطمئن نادیده گرفته شد.',8000);
          await loadStatus(); App.refreshCounts(true);
        } catch(err) {apply.disabled=false;toast.error(err.message || 'اصلاح انجام نشد');}
      });
    } catch(err) { toast.error(err.message || 'خطا در بررسی فایل ارزیابی'); }
  });
  }
  bindDateAudit('ticket','#auditTicketDates','#ticketDateSource');
  bindDateAudit('social','#auditSocialDates','#socialDateSource');
  const inp = $('#qInp');
  drop.addEventListener('click', () => inp.click());
  ['dragover', 'dragenter'].forEach((ev) => drop.addEventListener(ev, (e) => {
    e.preventDefault(); drop.style.borderColor = '#a78bfa'; drop.style.background = 'rgba(167,139,250,.06)';
  }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => {
    e.preventDefault(); drop.style.borderColor = 'rgba(167,139,250,.35)'; drop.style.background = '';
  }));
  drop.addEventListener('drop', (e) => {
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) ingest(e.dataTransfer.files);
  });
  inp.addEventListener('change', () => {
    if (inp.files && inp.files.length) ingest(inp.files);
    inp.value = '';
  });

  /* ------- فایل‌های درون سیستم (سرور) ------- */
  async function loadFiles() {
    const fl = $('#filesList');
    if (!fl) return;
    try {
      const st = await api.get('/api/calls/dirstatus');
      const files = (st.files || []).filter((f) => !f.skipped && f.rows > 0);
      if (!files.length) {
        fl.innerHTML = `<div style="color:var(--muted);text-align:center;padding:8px 0"><i class="fa-solid fa-inbox"></i> هنوز فایلی سیستم نیست</div>`;
        return;
      }
      const formFa = { tele: 'ریت المان ثابت تماس — Telesales', account: 'ریت المان ثابت تماس — اکانت', mlm: 'ریت المان ثابت تماس — MLM', situational:'خلاصه المان موقعیتی', ticket:'تیکت', social:'پیام‌رسان / سوشال' };
      fl.innerHTML = `<div style="border-top:1px solid var(--line-soft);padding-top:10px;margin-top:10px">
        <div style="font-size:12px;color:var(--muted);margin-bottom:7px">فایل‌های منبع (تعداد ردیف کل فایل، مستقل از بازه‌ی گزارش):</div>
        <table class="tbl" style="font-size:12px;margin:0">
          <thead><tr><th>فایل</th><th>نوع فرم</th><th>ردیف‌ها</th><th>حجم</th></tr></thead>
          <tbody>${files.map((f) => `<tr>
            <td style="direction:ltr;text-align:left;max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><i class="fa-solid fa-file-excel" style="color:#34d399"></i> ${esc(f.name)}</td>
            <td>${formFa[f.type] || f.type || '—'}</td>
            <td>${fa(f.rows)}</td>
            <td style="direction:ltr">${fmtSize(f.size)}</td>
          </tr>`).join('')}</tbody>
        </table></div>`;
    } catch (e) { fl.innerHTML = ''; }
  }

  /* ------- تقویم‌های بک‌اپ / پاک‌سازی ------- */
  JCal.attach($('#bupFromBtn'), { input:$('#bupFrom'), onPick(j) { $('#bupFrom').value = j ? C.formatJalali(j) : ''; } });
  JCal.attach($('#bupToBtn'), { input:$('#bupTo'), onPick(j) { $('#bupTo').value = j ? C.formatJalali(j) : ''; } });
  JCal.attach($('#clrFromBtn'), { input:$('#clrFrom'), onPick(j) { $('#clrFrom').value = j ? C.formatJalali(j) : ''; } });
  JCal.attach($('#clrToBtn'), { input:$('#clrTo'), onPick(j) { $('#clrTo').value = j ? C.formatJalali(j) : ''; } });

  $('#backupMonthSet',root).addEventListener('click',()=>{
    const range=C.jalaliMonthRange(Number(C.faToEn($('#backupYear',root).value)),Number($('#backupMonth',root).value));
    if(!range){toast.error('سال یا ماه نامعتبر است');return;} $('#bupFrom').value=C.formatJalali(range.from);$('#bupTo').value=C.formatJalali(range.to);
  });
  $('#backupUseGlobal',root).addEventListener('click',()=>{$('#bupFrom').value=App.dateRange.from;$('#bupTo').value=App.dateRange.to;});

  /* ------- بک‌اپ کامل ------- */
  $('#btnBackup').addEventListener('click', async () => {
    const b = $('#btnBackup'); b.disabled = true;
    try {
      const rawRange={from:$('#bupFrom').value.trim(),to:$('#bupTo').value.trim()};
      const error=QCReports.validateRange(rawRange);if(error)throw new Error(error);
      const fromJ=C.parseDate(rawRange.from),toJ=C.parseDate(rawRange.to);
      const from = fromJ ? C.formatJalali(fromJ) : '';
      const to = toJ ? C.formatJalali(toJ) : '';
      const qs = (from || to) ? '?from=' + encodeURIComponent(from) + '&to=' + encodeURIComponent(to) : '';
      const data = await api.get('/api/backup' + qs);
      const dateStr = (data.exportedAt || '').slice(0, 10).replace(/-/g, '');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `crm-qc-backup-${from?from.replaceAll('/','-'):'all'}_${to?to.replaceAll('/','-'):dateStr}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`بک‌اپ دانلود شد — ${fa(data.agents.length)} کارشناس / ${fa(data.tickets.length)} تیکت / ${fa(data.socials.length)} سوشال / ${fa((data.callFeedbacks || []).length)} تماس`);
    } catch (e) { toast.error(e.message); }
    b.disabled = false;
  });

  /* ------- بازیابی ------- */
  $('#btnRestoreSel').addEventListener('click', () => $('#restoreInp').click());
  $('#restoreInp').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = async () => {
      try {
        const obj = JSON.parse(rd.result);
        const isBackup = obj.schema === 'crm-qc-backup';
        const isRecovery = obj.teleRawData || obj.accRawData || obj.mlmRawData;
        if (!isBackup && !isRecovery) throw new Error('این فایل بک‌اپ سامانه یا فایل بازیابی پنل ریت نیست');
        const resEl = $('#restoreResult');
        resEl.style.display = '';
        const summary=isBackup ? `${(obj.tickets||[]).length} تیکت، ${(obj.socials||[]).length} سوشال، ${(obj.callFeedbacks||[]).length} ریت تماس · بازه ${obj.range&&obj.range.from||'ابتدا'} تا ${obj.range&&obj.range.to||'انتها'}` : `${(obj.teleRawData||[]).length+(obj.accRawData||[]).length+(obj.mlmRawData||[]).length} ریت تماس`;
        const mode=await UI.confirmImport(isBackup?'ورود آرشیو / بک‌اپ':'ورود فایل ریت',summary,isBackup?'تمام دیتای فعلیِ تیکت، سوشال، تماس و فهرست کارشناسان/تنظیمات با محتویات این بک‌اپ جایگزین می‌شود.':'فقط ریت‌های منبع qc_recovery.json جایگزین می‌شوند؛ سایر منابع محفوظ‌اند.');
        if(!mode){resEl.textContent='عملیات لغو شد؛ دیتای فعلی تغییر نکرد.';return;}
        try {
          const r=isBackup?await api.post('/api/backup',{backup:obj,mode}):await api.post('/api/calls',{recovery:obj,mode});
          if(!root.isConnected)return;
          resEl.style.background='var(--good-soft)';resEl.style.color='var(--good)';
          resEl.textContent=isBackup?`${mode==='append'?'ادغام':'جایگزینی'} موفق — اکنون ${r.restored.tickets} تیکت، ${r.restored.socials} سوشال، ${r.restored.calls} ریت تماس و ${r.restored.agents} کارشناس موجود است.`:'ورود ریت با روش انتخاب‌شده انجام شد.';
          toast.success(mode==='append'?'داده اضافه شد؛ آرشیو قبلی محفوظ است':'داده با تأیید شما جایگزین شد');
          await App.boot();await loadStatus();if(!STANDALONE)loadFiles();
        } catch(error){resEl.style.color='var(--bad)';resEl.textContent='خطا: '+error.message;}

      } catch (ex) { toast.error(ex.message || 'فایل نامعتبر'); }
      e.target.value = '';
    };
    rd.readAsText(f, 'utf-8');
  });

  /* ------- پاک‌سازی تاریخی / کامل ------- */
  $('#btnClearCalls').addEventListener('click', () => {
    const rawRange={from:$('#clrFrom').value.trim(),to:$('#clrTo').value.trim()};
    const error=QCReports.validateRange(rawRange);if(error){toast.error(error);return;}
    const fromJ=C.parseDate(rawRange.from),toJ=C.parseDate(rawRange.to);
    if (!fromJ && !toJ) { toast.info('حداقل یک تاریخ را انتخاب کنید، یا دکمه «پاک کردن کامل» را بزنید'); return; }
    const from = fromJ ? C.formatJalali(fromJ) : '';
    const to = toJ ? C.formatJalali(toJ) : '';
    confirmDlg('پاک‌سازی بازه‌دار دیتای تماس',
      `ردیف‌هایی که تاریخ بررسی آنان بین ${from ? esc(fa(from)) : 'شروع'} و ${to ? esc(fa(to)) : 'پایان'} است پاک می‌شود. فایل‌های آپلودی در پوشه باقی می‌مانند و سرور دوباره جارو می‌کند.`,
      async () => {
        try {
          const qs = '?from=' + encodeURIComponent(from) + '&to=' + encodeURIComponent(to);
          const r = await api.del('/api/calls' + qs);
          toast.success(`${fa(r.removed || 0)} ردیف پاک شد`);
          loadStatus();
          if (!STANDALONE) loadFiles();
        } catch (e) { toast.error(e.message); }
      },
      'بله، پاک شود'
    );
  });

  $('#btnClearCallsAll').addEventListener('click', () => {
    confirmDlg('پاک‌سازی کامل دیتای تماس',
      'همه ردیف‌های ریت تماس (Telesales، اکانت، MLM) برای همیشه پاک می‌شود. فایل‌های آپلودی در پوشه می‌مانند و با بازخوانی بعدی سرور دوباره آمده‌اند.',
      async () => {
        try {
          const r = await api.del('/api/calls');
          toast.success(`پاک شد — ${fa(r.removed || 0)} ردیف`);
          loadStatus();
          if (!STANDALONE) loadFiles();
        } catch (e) { toast.error(e.message); }
      },
      'بله، پاک شود'
    );
  });

  $('#btnRescan').addEventListener('click', () => { loadStatus(); loadSummaryMove(); if (!STANDALONE) loadFiles(); toast.info('تازه‌سازی شد'); });

  App.onDateRangeChange(loadStatus);
  await loadStatus();
  await loadSummaryMove();
  if (!STANDALONE) await loadFiles();
}

App.register('data', { title: 'مرکز داده', render });
})();
