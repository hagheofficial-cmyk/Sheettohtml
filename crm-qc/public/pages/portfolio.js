/* portfolio.js — پرونده‌ی همه‌ی کارشناسان رجیستری، حتی بدون ارزیابی؛ تیم + بازه‌ی سراسری. */
(function () {
'use strict';
const { C, $, $$, api, fa, esc, el, toast, scorePill, rateCell, emptyState, debounce, scoreColorHex, triValue, callRedlineBadge, bindCallRedlines, callTimeCell } = UI;

const FORM_TYPE_FA = { tele: 'Telesales', account: 'تیم اکانت', mlm: 'MLM/BNPL' };

async function render(root, arg) {
  root.innerHTML = `
    <div class="page-head">
      <div class="ph-ic"><i class="fa-solid fa-id-card-clip"></i></div>
      <div><h2>پرونده کارشناس</h2><p>همه‌ی کارشناسان مدیریت کارشناسان — کلیک روی هر سطر برای نمره‌ها، معیارها و جزئیات هر تماس</p></div>
      <div class="spacer"></div>
    </div>

    <div class="card" style="margin-bottom:16px">
      <div class="filters plain">
        <div class="field" style="flex:1.4;min-width:220px"><label>جستجوی کارشناس (نام یا داخلی)</label>
          <div style="position:relative">
            <input class="input" id="pSearch" placeholder="مثلاً: الهه عسگری یا ۳۰۱۲ یا 3012" dir="auto" autocomplete="off">
            <div id="pSugg" style="position:absolute;top:100%;left:0;right:0;background:var(--panel);border:1px solid var(--border);border-radius:0 0 10px 10px;max-height:230px;overflow-y:auto;z-index:50;display:none"></div>
          </div>
        </div>
        <div id="pTeamSlot"></div>
        <div class="field grow-0"><label>&nbsp;</label><button class="btn ghost" id="pReset"><i class="fa-solid fa-rotate-right"></i> بازنشانی</button></div>

      </div>
    </div>

    <div class="card" style="margin-bottom:16px"><div class="card-head"><div><h3>خروجی گروهی کارنامه‌ها</h3><div class="sub">یک پرونده کامل برای هر کارشناس، در یک فایل ZIP</div></div></div>
      <div class="card-pad" style="display:flex;gap:10px;align-items:end;flex-wrap:wrap">
        <div class="field"><label>تیم</label><select class="input" id="bulkTeam"><option value="">انتخاب تیم</option></select></div>
        <div class="field"><label>ماه مالی</label><select class="input" id="bulkFiscal"><option value="">انتخاب ماه مالی</option></select></div>
        <div class="field"><label>نوع فایل</label><select class="input" id="bulkFormat"><option value="pdf">PDF</option><option value="png">عکس PNG</option></select></div>
        <button class="btn primary" id="bulkStart">ساخت ZIP کارنامه‌ها</button><button class="btn ghost" id="bulkCancel" hidden>لغو</button>
        <span id="bulkProgress" role="status" aria-live="polite"></span>
      </div></div>
    <div class="card" id="pAll" style="margin-bottom:16px"><div class="loading-page"><div class="spinner"></div><p>در حال بارگذاری فهرست کارشناسان…</p></div></div>

`;

  const agents = await api.get('/api/agents');
  const master = $('#pAll', root), sugg = $('#pSugg', root);
  let profileBody = null, profileModal = null;
  if (!master) return;
  let curAgent = null, curData = null, originalProfile = null, lastCombined = [], historyCalls = [];
  let masterId = 0, profileId = 0;
  const teams = [...new Set(agents.map((a) => a.team).filter(Boolean))];
  const msTeams = UI.multiSelect({ label: 'تیم کارشناس', allLabel: 'همه تیم‌ها',
    items: teams.map((t) => ({ value: t, label: t })), onChange: () => {
      const selected = msTeams.getValues();
      if (curAgent && selected.length && !selected.includes((agents.find((a) => a.name === curAgent) || {}).team)) {
        clearProfile();
      }
      refresh();
    } });
  /* اسلات تیم فقط داخل همین نما؛ اگر ناوبری تازه‌ای شروع شده باشد (یا نما از DOM
     جدا شده باشد) رندر را رها می‌کنیم تا به عنصر نماهای دیگر دست نزنیم. */
  const teamSlot = $('#pTeamSlot', root);
  if (!teamSlot || !root.isConnected) return;
  teamSlot.replaceWith(msTeams);

  const bulkTeam = $('#bulkTeam',root), bulkFiscal = $('#bulkFiscal',root), bulkStart = $('#bulkStart',root), bulkCancel = $('#bulkCancel',root), bulkProgress = $('#bulkProgress',root);
  bulkTeam.innerHTML += teams.map(t => `<option value="${esc(t)}">${esc(QCParse.displayTeam(t))}</option>`).join('');
  bulkFiscal.innerHTML += (App.fiscalOptions ? App.fiscalOptions() : []).slice().reverse().map(m => `<option value="${esc(m.id)}">${esc(m.name)} — ${esc(m.from)} تا ${esc(m.to)}</option>`).join('');
  let bulkStopped = false;
  bulkCancel.addEventListener('click', () => { bulkStopped = true; bulkProgress.textContent = 'در حال لغو…'; });
  bulkStart.addEventListener('click', async () => {
    const team = bulkTeam.value, month = (App.fiscalOptions ? App.fiscalOptions() : []).find(m => m.id === bulkFiscal.value), format = $('#bulkFormat',root).value;
    if (!team || !month) { toast.error('تیم و ماه مالی را انتخاب کنید'); return; }
    if (typeof window.JSZip !== 'function') { toast.error('کتابخانه ZIP بارگذاری نشده است'); return; }
    const zip = new window.JSZip(), errors = [], token = window.QCAuth && window.QCAuth.token;
    const safe = name => String(name || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').replace(/^\.+/, '').trim() || 'کارشناس';
    bulkStopped = false; bulkStart.disabled = true; bulkCancel.hidden = false; bulkTeam.disabled = true; bulkFiscal.disabled = true; $('#bulkFormat',root).disabled = true; master.style.pointerEvents = 'none'; msTeams.style.pointerEvents = 'none'; $('#pSearch',root).disabled = true;
    const host = document.createElement('div'); host.className = 'profile-content';
    host.style.cssText = 'position:fixed;left:-20000px;top:0;width:1200px;z-index:-1'; document.body.appendChild(host);
    try {
      clearProfile();
      const q = new URLSearchParams({team, from: month.from, to: month.to});
      const listing = await api.getExact('/api/portfolio/agents?' + q.toString());
      const people = listing.rows || [];
      if (!people.length) throw new Error('کارشناسی برای این تیم پیدا نشد');
      let completed = 0;
      for (const [i, person] of people.entries()) {
        if (bulkStopped || !root.isConnected || (window.QCAuth && window.QCAuth.token) !== token) { bulkStopped = true; break; }
        bulkProgress.textContent = `در حال ساخت ${fa(i+1)} از ${fa(people.length)}: ${person.name}`;
        try {
          const query = new URLSearchParams({ident: person.name, team, from: month.from, to: month.to});
          const data = await api.getExact('/api/portfolio?' + query.toString());
          if (bulkStopped || !root.isConnected || (window.QCAuth && window.QCAuth.token) !== token) { bulkStopped = true; break; }
          App.clearCharts(); curData = data;
          renderProfile(host, data, `${month.name} · ${month.from} تا ${month.to}`);
          App.charts.forEach(c => { if (c.update) c.update('none'); });
          const blob = format === 'pdf' ? (await QCCapture.downloadPdf(host, person.name, revealAll, {blob:true})).blob : await QCCapture.imageBlob(host, revealAll);
          zip.file(`${String(i+1).padStart(3,'0')} - ${safe(person.name)}.${format}`, blob); completed++;
        } catch (e) { errors.push(person.name + ': ' + (e.message || e)); }
      }
      if (bulkStopped) { bulkProgress.textContent = 'عملیات لغو شد؛ فایلی دانلود نشد.'; return; }
      if (!completed) throw new Error('هیچ کارنامه‌ای ساخته نشد. ' + errors.join('؛ '));
      if (errors.length) zip.file('خطاهای خروجی.txt', errors.join('\n'));
      bulkProgress.textContent = 'در حال فشرده‌سازی…';
      const blob = await zip.generateAsync({type:'blob', compression:'DEFLATE'});
      if (bulkStopped || !root.isConnected || (window.QCAuth && window.QCAuth.token) !== token) { bulkProgress.textContent = 'عملیات لغو شد؛ فایلی دانلود نشد.'; return; }
      const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = `کارنامه ${safe(team)} - ${safe(month.name)}.zip`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1500);
      bulkProgress.textContent = `${fa(completed)} کارنامه آماده شد${errors.length ? '؛ ' + fa(errors.length) + ' خطا در فایل خطاهای خروجی' : ''}.`;
      if (errors.length) toast.error('بعضی پرونده‌ها ساخته نشدند؛ فایل خطاهای خروجی را بررسی کنید'); else toast.success('ZIP کارنامه‌ها آماده شد');
    } catch (e) { bulkProgress.textContent = 'خطا در ساخت ZIP'; toast.error(e.message); }
    finally { host.remove(); App.clearCharts(); curData = null; bulkStart.disabled = false; bulkCancel.hidden = true; bulkTeam.disabled = false; bulkFiscal.disabled = false; $('#bulkFormat',root).disabled = false; master.style.pointerEvents = ''; msTeams.style.pointerEvents = ''; $('#pSearch',root).disabled = false; }
  });

  /* ------------------------- فهرست اصلی کارشناسان با دیتا ------------------------- */
  function periodQ() {
    const q = new URLSearchParams();
    const selected = msTeams.getValues();
    if (selected.length) q.set('team', selected.join(','));
    return q;
  }

  async function renderMaster() {
    const wrap = master, request = ++masterId;
    if (!wrap.isConnected) return;
    wrap.innerHTML = `<div class="loading-page"><div class="spinner"></div><p>در حال بارگذاری فهرست…</p></div>`;
    try {
      const q = periodQ();
      const d = await api.get('/api/portfolio/agents?' + q.toString());
      if (request !== masterId || !wrap.isConnected) return;
      const rows = (d.rows || []).slice().sort((a, b) => (b.finalScore == null ? -1 : b.finalScore) - (a.finalScore == null ? -1 : a.finalScore) || (b.totalCount || 0) - (a.totalCount || 0));
      lastCombined = rows;
      if (!rows.length) { wrap.innerHTML = `<div class="card-pad">${emptyState('fa-users', 'کارشناسی در این تیم نیست', 'کارشناس را در مدیریت کارشناسان اضافه کنید یا فیلتر تیم را تغییر دهید.')}</div>`; return; }
      wrap.innerHTML = `
        <div class="card-head teal"><div class="head-icon"><i class="fa-solid fa-users"></i></div>
          <div><h3>کارشناس ها</h3><div class="sub">${fa(rows.length)} کارشناس · کلیک روی سطر = پرونده کامل؛ نمره‌ی خالی در میانگین صفر حساب نمی‌شود.</div></div></div>
        <div class="table-wrap" style="max-height:400px;overflow-y:auto">
          <table class="tbl">
            <thead><tr>
              <th>کارشناس</th><th>تیم</th>
              <th>تعداد ریت تیکت</th><th>میانگین نمره تیکت</th>
              <th>تعداد ریت سوشال</th><th>میانگین نمره سوشال</th>
              <th>تعداد ریت تماس</th><th>میانگین نمره تماس</th>
              <th>ردلاین</th><th>نمره نهایی وزنی</th><th>میانگین ساده ریت‌ها</th>
            </tr></thead>
            <tbody>${rows.map(r => `<tr style="cursor:pointer" data-name="${esc(r.name)}" title="جزئیات ${esc(r.name)}">
              <td class="cell-main">${esc(r.name)}${r.active === false ? ' <span class="badge gray">بایگانی</span>' : ''}${!r.registered ? '<div class="cell-sub">در فایل‌های واردشده؛ در مدیریت کارشناسان ثبت نشده</div>' : ''}</td>
              <td><span class="tag-team">${esc(QCParse.displayTeam(r.team || '—'))}</span></td>
              <td>${fa(r.ticketCount || 0)}</td><td>${r.ticketAvg === '' ? '—' : scorePill(r.ticketAvg)}</td>
              <td>${fa(r.socialCount || 0)}</td><td>${r.socialAvg === '' ? '—' : scorePill(r.socialAvg)}</td>
              <td>${fa(r.callCount || 0)}</td><td>${r.callAvg === '' ? '—' : scorePill(r.callAvg)}</td>
              <td>${redlinesCell(r)}</td>
              <td>${r.finalScore == null ? '—' : scorePill(r.finalScore)}</td>
              <td>${r.avgScore === '' ? '—' : scorePill(r.avgScore)}</td>
            </tr>`).join('')}</tbody>
          </table>
        </div>`;
      $$('tbody tr', wrap).forEach(tr => tr.addEventListener('click', () => pickAgent(tr.dataset.name)));
    } catch (e) {
      if (request !== masterId || !wrap.isConnected) return;
      wrap.innerHTML = `<div class="card-pad">${emptyState('fa-triangle-exclamation', 'خطای بارگذاری', e.message)}</div>`;
    }
  }

  function redlinesCell(row) {
    return [['تیکت', row.ticketRedline], ['سوشال', row.socialRedline], ['تماس', row.callRedline]]
      .filter((x) => x[1] > 0).map((x) => `<span class="badge bad">${x[0]}: ${fa(x[1])}</span>`).join(' ') || '-';
  }
  function clearProfile() {
    profileId++; curAgent = null; curData = null; originalProfile = null; const search = $('#pSearch', root); if (search) search.value = '';
    if(profileModal && profileModal.isConnected) profileModal.close();
    profileModal=null;profileBody=null;historyCalls=[];App.clearCharts();
  }
  async function refresh() {
    const name = curAgent;
    await Promise.all([renderMaster(), name ? load(name) : Promise.resolve()]);
  }

  /* ------------------------- جستجوی نام ------------------------- */
  function matchAgents(q) {
    q = C.faToEn(String(q || '')).trim().toLowerCase();
    if (!q) return [];
    const dig = q.replace(/[^0-9]/g, '');
    const selectedTeams = msTeams.getValues();
    const fromAgents = agents.filter(a => (!selectedTeams.length || selectedTeams.includes(a.team)) &&
      (a.name.toLowerCase().includes(q) || (dig.length >= 2 && String(a.ext).includes(dig))));
    // + کارشناسان دیتای تماس که درگانسی نیستند
    const agentNames = new Set(agents.map(a => a.name));
    const callOnly = (lastCombined || [])
      .filter(r => !agentNames.has(r.name) && r.name && r.name.toLowerCase().includes(q))
      .map(r => ({ name: r.name, team: r.team || '(دیتای تماس)', ext: null, active: true }));
    return [...fromAgents, ...callOnly];
  }

  function renderSugg() {
    const list = matchAgents($('#pSearch', root) ? $('#pSearch', root).value : '').slice(0, 12);
    if (!list.length) { sugg.style.display = 'none'; sugg.innerHTML = ''; return; }
    sugg.innerHTML = list.map(a => `
      <button class="btn ghost" style="display:flex;justify-content:space-between;width:100%;border-radius:0;border-bottom:1px solid var(--border)" data-name="${esc(a.name)}">
        <span>${esc(a.name)}</span>
        <span style="color:var(--muted);font-size:11px">${a.ext != null ? 'داخلی ' + fa(a.ext) : ''} · ${esc(QCParse.displayTeam(a.team))}</span>
      </button>`).join('');
    sugg.style.display = 'block';
    $$('button', sugg).forEach(b => b.addEventListener('mousedown', (e) => {
      e.preventDefault();
      pickAgent(b.dataset.name);
      sugg.style.display = 'none';
    }));
  }

  const searchBox = $('#pSearch', root);
  searchBox.addEventListener('input', debounce(renderSugg, 150));
  searchBox.addEventListener('focus', renderSugg);
  searchBox.addEventListener('blur', () => setTimeout(() => { sugg.style.display = 'none'; }, 180));
  searchBox.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const list = matchAgents(searchBox.value);
      if (list.length) { pickAgent(list[0].name); const box = $('#pSugg', root); if (box) box.style.display = 'none'; }
    }
  });

  function ensurePopup() {
    if(profileModal && profileModal.isConnected)return;
    profileModal=UI.modal(`${UI.modalHead('پروفایل عملکرد کارشناس','fa-id-card')}<div class="profile-toolbar">
      <div class="field"><label>از تاریخ بررسی</label><div class="date-f"><input class="input" id="pFrom" dir="ltr" value="${esc(App.dateRange.from)}"><button class="cal-btn" id="pFromCal" type="button" aria-label="تقویم شروع"><i class="fa-regular fa-calendar"></i></button></div></div>
      <div class="field"><label>تا تاریخ بررسی</label><div class="date-f"><input class="input" id="pTo" dir="ltr" value="${esc(App.dateRange.to)}"><button class="cal-btn" id="pToCal" type="button" aria-label="تقویم پایان"><i class="fa-regular fa-calendar"></i></button></div></div>
      <button class="btn soft" id="pRangeApply">اعمال بازه</button><span class="profile-period" id="pLoadedPeriod"></span>
      <div class="toolbar-actions"><button class="btn success-soft" id="pXls" disabled><i class="fa-solid fa-file-excel"></i> اکسل</button><button class="btn soft" id="pPdf" disabled><i class="fa-solid fa-file-pdf"></i> PDF</button><button class="btn primary" id="pImage" disabled><i class="fa-solid fa-image"></i> تصویر</button></div></div>
      <details class="card" style="margin:12px 0" id="pManualPanel"><summary class="card-pad" style="cursor:pointer">تغییر نمره برای خروجی این کارنامه</summary>
        <div class="card-pad" style="display:flex;gap:10px;align-items:end;flex-wrap:wrap">
          ${[['call','ثابت تماس'],['situational','موقعیتی'],['ticket','تیکت'],['social','سوشال']].map(([key,label]) => `<div class="field"><label for="pManual-${key}">${label}</label><input class="input" id="pManual-${key}" inputmode="decimal" dir="ltr" placeholder="نمره اصلی"></div>`).join('')}
          <button class="btn primary" id="pManualApply" type="button" disabled>اعمال در کارنامه</button><button class="btn ghost" id="pManualReset" type="button" disabled>بازگشت به نمرات اصلی</button>
          <span style="font-size:12px;color:var(--muted)">فقط برای این کارنامه و خروجی تکی؛ نمرات اصلی و خروجی گروهی تغییر نمی‌کنند. فیلد خالی یعنی نمره اصلی.</span>
        </div></details>
      <div class="profile-content" id="pBody"></div>`,{className:'profile-modal',lg:true,onClose(){profileId++;curAgent=null;curData=null;originalProfile=null;profileBody=null;profileModal=null;historyCalls=[];App.clearCharts();}});
    profileBody=$('#pBody',profileModal);
    const apply=()=>App.setDateRange({from:$('#pFrom').value.trim(),to:$('#pTo').value.trim()});
    $('#pRangeApply').addEventListener('click',apply);
    JCal.attach($('#pFromCal'),{input:$('#pFrom'),onPick:apply});JCal.attach($('#pToCal'),{input:$('#pTo'),onPick:apply});
    const keys = ['call','situational','ticket','social'];
    $('#pManualApply',profileModal).addEventListener('click', () => {
      if (!originalProfile) return;
      const overrides = {};
      for (const key of keys) {
        const input = $('#pManual-' + key, profileModal);
        const raw = C.faToEn(input.value).trim().replace(/٫/g, '.');
        input.classList.remove('invalid');
        if (!raw) continue;
        if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) || Number(raw) > 100) {
          input.classList.add('invalid'); input.focus();
          toast.error('نمره باید عددی بین ۰ تا ۱۰۰ باشد'); return;
        }
        overrides[key] = Number(raw);
      }
      const components = {...originalProfile.finalComponents, ...overrides};
      const base = {call:45, situational:25, ticket:15, social:15};
      const present = keys.filter(key => components[key] !== '' && components[key] != null && Number.isFinite(components[key]));
      const denominator = present.reduce((sum,key) => sum + base[key], 0);
      const weights = Object.fromEntries(keys.map(key => [key, present.includes(key) ? C.round2(base[key]*100/denominator) : null]));
      curData = {...originalProfile, finalComponents: components, finalWeights: weights,
        finalScore: denominator ? C.round2(present.reduce((sum,key)=>sum+base[key]*components[key],0)/denominator) : null,
        tickets: {...originalProfile.tickets, avgScore: components.ticket},
        socials: {...originalProfile.socials, avgScore: components.social},
        calls: {...originalProfile.calls, avgScore: components.call},
        situationalIssue: Object.hasOwn(overrides,'situational') ? '' : originalProfile.situationalIssue,
        _manualSituational: Object.hasOwn(overrides,'situational'), _manualCall: Object.hasOwn(overrides,'call')};
      App.clearCharts(); renderProfile(profileBody, curData, $('#pLoadedPeriod',profileModal).dataset.period);
    });
    $('#pManualReset',profileModal).addEventListener('click', () => {
      keys.forEach(key => { const input=$('#pManual-'+key,profileModal); input.value=''; input.classList.remove('invalid'); });
      $('#pManualApply',profileModal).click();
    });
    $('#pXls').addEventListener('click',exportExcel);
    $('#pPdf').addEventListener('click',exportPdf);
    const captureName=()=>`${curData.agent.name} — ${curData.scope.from||'ابتدا'} تا ${curData.scope.to||'انتها'}`;
    const beforeCapture=()=>{App.charts.forEach(chart=>{if(chart.update)chart.update('none');});};
    $('#pImage').addEventListener('click',async()=>{
      if(!curData || !profileBody)return;
      const button=$('#pImage');button.disabled=true;
      try{
        beforeCapture();
        await QCCapture.download(profileBody,captureName(),revealAll);
        toast.success('عکس کامل پرونده در بازه‌ی نمایش‌داده‌شده آماده شد');
      }catch(e){toast.error(e.message);}finally{if(button.isConnected)button.disabled=!curData;}
    });
  }
  async function pickAgent(name) {
    const search = $('#pSearch', root); if (search) search.value = name;
    ensurePopup();curAgent=name;await load(name);
  }

  $('#pReset').addEventListener('click', () => {
    msTeams.setValues([]); clearProfile(); renderMaster();
  });

  async function load(name) {
    const body = profileBody, request = ++profileId;
    if (!body || !body.isConnected) return;
    curData = null; originalProfile = null; if(profileModal) { $('#pManualApply',profileModal).disabled=true; $('#pManualReset',profileModal).disabled=true; ['call','situational','ticket','social'].forEach(key=>{const input=$('#pManual-'+key,profileModal);input.value='';input.classList.remove('invalid');}); } $('#pXls').disabled = true; $('#pImage').disabled=true; if($('#pPdf'))$('#pPdf').disabled=true;
    body.innerHTML = `<div class="loading-page"><div class="spinner"></div></div>`;
    const q = periodQ(); q.set('ident', name);
    try {
      const data = await api.get('/api/portfolio?' + q.toString());
      if (request !== profileId || !body.isConnected) return;
      App.clearCharts();
      curAgent = name; curData = data; originalProfile = data; $('#pManualApply',profileModal).disabled=false; $('#pManualReset',profileModal).disabled=false; $('.modal-head h3',profileModal).textContent='پروفایل عملکرد — '+data.agent.name; $('#pXls').disabled = false;$('#pImage').disabled=false;if($('#pPdf'))$('#pPdf').disabled=false;
      const scope=data.scope || {from:App.dateRange.from,to:App.dateRange.to};data.scope=scope;
      $('#pFrom').value=scope.from;$('#pTo').value=scope.to;
      const periodOr=scope.from||scope.to?'از '+fa(scope.from||'ابتدا')+' تا '+fa(scope.to||'انتها'):'همه تاریخ‌ها';
      $('#pLoadedPeriod').textContent='بازه‌ی داده‌ی نمایش‌داده‌شده: '+periodOr; $('#pLoadedPeriod').dataset.period=periodOr;
      renderProfile(body, data, periodOr);
    } catch (e) {
      if (request !== profileId || !body.isConnected) return;
      curData = null;
      body.innerHTML = `<div class="card">${emptyState('fa-circle-exclamation', 'خطا', e.message)}</div>`;
    }
  }

  /* ------------------------------ رندر ------------------------------ */
  /* در نسخه‌ی عکس/PDF هیچ جزئیاتی پنهان نماند */
  const revealAll = (copy) => { copy.querySelectorAll('.call-detail-row,.rating-detail-row,[hidden]').forEach((node) => { node.hidden = false; }); };

  const kpi = (icon, label, val, sub, cls) => `
    <div class="kpi ${cls || ''}">
      <div class="kpi-ic"><i class="fa-solid ${icon}"></i></div>
      <div><div class="kpi-val">${val}</div><div class="kpi-lbl">${label}</div>${sub ? `<div style="font-size:11px;color:var(--muted);margin-top:4px">${sub}</div>` : ''}</div>
    </div>`;

  /* سوابق تیکت/سوشال: جزئیات هر ردیف همان‌جا باز است؛ دکمه‌ی اضافه لازم نیست. */
  function ticketTable(rows) {
    if (!rows.length) return emptyState('fa-ticket', 'بدون سوابق تیکت', '');
    return `<table class="tbl history-tbl"><thead><tr><th>کد تیکت</th><th>تاریخ بررسی</th><th>نمره</th></tr></thead>
      <tbody>${rows.slice().sort((a, b) => (b.id - a.id)).map(r => `<tr class="history-main">
        <td>${esc(r.ticketCode)}</td><td dir="ltr">${fa(r.reviewDate)}</td><td>${scorePill(r.score)}</td></tr>
        <tr class="rating-detail-row"><td colspan="3">${ticketDetail(r)}</td></tr>`).join('')}</tbody></table>`;
  }
  function socialTable(rows) {
    if (!rows.length) return emptyState('fa-comments', 'بدون سوابق سوشال', '');
    const slaTxt = (s) => s.slaStatus === 'رعایت شده' ? '<span class="badge ok">رعایت</span>' : s.slaStatus === 'رعایت نشده' ? '<span class="badge bad">رد شده</span>' : '—';
    return `<table class="tbl history-tbl"><thead><tr><th>تاریخ بررسی</th><th>SLA</th><th>نمره</th></tr></thead>
      <tbody>${rows.slice().sort((a, b) => (b.id - a.id)).map(r => `<tr class="history-main">
        <td dir="ltr">${fa(r.reviewDate)}</td><td>${slaTxt(r)}</td><td>${scorePill(r.score)}</td></tr>
        <tr class="rating-detail-row"><td colspan="3">${socialDetail(r)}</td></tr>`).join('')}</tbody></table>`;
  }
  function ticketDetail(r){return `<div class="detail-row">QC: ${esc(r.qcAgent||'—')} · تاریخ ایجاد: ${fa(r.ticketDate)} · ردلاین: ${QCReports.hasRedline(r,'ticket')?'۱':'-'}<br>
      پیگیری: ${triValue(r.q1)} · یادداشت: ${triValue(r.q2)} · دلیل بستن: ${triValue(r.q3)} · اکشن CRM: ${triValue(r.q4)}<div style="white-space:pre-wrap">${esc(r.comment||'')}</div></div>`;}
  function socialDetail(r){return `<div class="detail-row">QC: ${esc(r.qcAgent||'—')} · پیام‌رسان: ${esc(r.messenger||'—')} · وضعیت: ${esc(r.responseStatus||'—')}<br>
      دریافت: ${fa(r.receiveDate)} ${fa(r.receiveTime)} · پاسخ: ${fa(r.replyDate)} ${fa(r.replyTime)} · دقیقه کاری: ${fa(r.durationMin)}<br>
      SLA: ${triValue(r.qSla)} · پیگیری: ${triValue(r.qFollow)} · پایان‌بندی: ${triValue(r.qClosing)} · لحن: ${triValue(r.qTone)}<div style="white-space:pre-wrap">${esc(r.delayReason||'')} ${esc(r.reasonVerdict||'')} ${esc(r.comment||'')}</div></div>`;}
  function callTable(rows) {
    if (!rows.length) return emptyState('fa-headset', 'بدون دیتای ریت تماس', 'بازه‌ی تاریخ را تغییر دهید یا از مرکز داده فایل QC وارد کنید.');
    historyCalls = rows.slice().sort((a, b) => {
      const aj = C.parseDate(a.reviewDate), bj = C.parseDate(b.reviewDate);
      return aj && bj ? C.jalaliCmp(bj, aj) : (bj ? 1 : aj ? -1 : 0);
    });
    // Build a single matrix, preserving form/team and historical labels. Two
    // different versions of the same key must never be silently conflated.
    const columns = [], positions = new Map();
    const matrix = historyCalls.map(row => {
      const team = row.criteriaTeam || row.team || (curData && curData.agent.team) || '';
      const definitions = QCParse.definitionsFor(row.formType, team);
      const snapshot = Array.isArray(row.criteriaSnapshot) ? row.criteriaSnapshot : [];
      const snapshotKeys = snapshot.filter(d => d.active !== false).map(d => d.key);
      const keys = [...new Set((snapshotKeys.length ? snapshotKeys : QCReports.criteriaKeys([row], row.formType, QCParse)).concat(Object.keys(row.elements || {})))];
      const values = new Map();
      keys.forEach(key => {
        const old = snapshot.find(d => d.key === key), def = definitions.find(d => d.key === key);
        const label = (old && old.label) || (def && def.label) || QCParse.labelOf(row.formType, key, team);
        const identity = JSON.stringify([row.formType || '', team, key, label]);
        if (!positions.has(identity)) {
          positions.set(identity, columns.length);
          columns.push({ identity, label, form: FORM_TYPE_FA[row.formType] || row.formType || '—', team });
        }
        values.set(identity, QCParse.elementValue(Object.assign({}, row, { team }), key));
      });
      return values;
    });
    // Use proportional widths instead of a hard minimum: all columns remain
    // within the profile viewport, including when a form has many criteria.
    const weights = [3, 5, 3, 3, 2].concat(columns.map(() => 1), [3, 3, 7]);
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    const multipleGroups = new Set(columns.map(c => c.form + '|' + c.team)).size > 1;
    return `<table class="tbl profile-call-table" id="pCallHistory">
      <colgroup>${weights.map(w => `<col style="width:${w * 100 / totalWeight}%">`).join('')}</colgroup>
      <thead>${columns.length ? `<tr><th class="profile-legend-head" colspan="${weights.length}"><div class="profile-criterion-legend">${columns.map((col, i) => `<span class="profile-legend-item"><b>${fa(i + 1)}</b> ${esc(col.label)}${multipleGroups ? ` <small>(${esc(col.form)}${col.team ? ' · ' + esc(QCParse.displayTeam(col.team)) : ''})</small>` : ''}</span>`).join('')}</div></th></tr>` : ''}
      <tr><th>تاریخ بررسی</th><th>لید و شماره تماس</th><th>فرم</th><th>کارشناس QC</th><th>نمره</th>${columns.map((col, i) => `<th class="profile-criterion-head" title="${esc(col.label)} — ${esc(col.form)}${col.team ? ' · ' + esc(QCParse.displayTeam(col.team)) : ''}"><span aria-hidden="true">${fa(i + 1)}</span><span class="profile-visually-hidden"> ${esc(col.label)} (${esc(col.form)}${col.team ? ' · ' + esc(QCParse.displayTeam(col.team)) : ''})</span></th>`).join('')}<th>ردلاین</th><th>زمان تماس</th><th>کامنت QC</th></tr></thead>
      <tbody>${historyCalls.map((row, index) => `<tr id="pCallDetails-${index}" class="profile-call-row">
          <td><span dir="ltr">${fa(row.reviewDate || '—')}</span>${row.callDate ? `<div class="cell-sub">تاریخ تماس: <span dir="ltr">${fa(row.callDate)}</span></div>` : ''}</td>
          <td class="cell-main">${esc(row.leadName || '—')}<div class="cell-sub" dir="ltr">${esc(row.leadPhone || '—')}</div></td>
          <td>${esc(FORM_TYPE_FA[row.formType] || row.formType || '—')}</td>
          <td>${esc(row.qcAgent || '—')}</td><td>${scorePill(row.score)}</td>
          ${columns.map(col => `<td class="profile-criterion-value">${matrix[index].has(col.identity) ? triValue(matrix[index].get(col.identity)) : '<span title="این المان برای این فرم نیست">·</span>'}</td>`).join('')}
          <td>${callRedlineBadge(row, index)}${row.redlineReason ? `<div class="profile-redline-reason">${esc(row.redlineReason)}</div>` : ''}</td>
          <td>${callTimeCell(row)}</td>
          <td class="profile-call-comment">${esc(row.qcComment || '—')}</td>
        </tr>`).join('')}</tbody></table>`;
  }

  /* ---------- کارت نرخ موفقیت معیارهای تماس (پرتفوی) ---------- */
  function criteriaCard(byTypeRates) {
    if (!Array.isArray(byTypeRates) || !byTypeRates.length) return '';
    const FORM__LABEL = { tele: 'Telesales', account: 'تیم اکانت', mlm: 'MLM/BNPL' };
    const ids = [];
    const cards = byTypeRates.map((bt, bi) => {
      if (!bt.rates || !bt.rates.length) return '';
      const rows = bt.rates.map((r, ri) => {
        const lbl = r.label || window.QCParse.labelOf(bt.form,r.key,curData && curData.agent.team);
        const cid = 'cr-' + bi + '-' + ri;
        ids.push(cid);
        const st = r.successRate === '' ? null : r.successRate;
        const bar = st == null ? 'width:0%' : `width:${st}%;background:${scoreColorHex(st)}`;
        return `<tr>
          <td style="font-size:12px">${esc(lbl)} <span style="color:var(--muted);font-size:10px">(${fa(r.ok)}/${fa(r.total)})</span></td>
          <td style="width:1%;white-space:nowrap;text-align:center">
            <div style="display:flex;align-items:center;gap:8px">
              <div style="flex:1;height:7px;background:rgba(148,163,184,.12);border-radius:999px;overflow:hidden;min-width:120px"><div style="${bar};height:100%;border-radius:999px"></div></div>
              <span style="flex-shrink:0;font-weight:600;font-size:12px;width:44px;text-align:left">${st == null ? '—' : fa(st) + '٪'}</span>
            </div>
          </td>
        </tr>`;
      }).join('');
      return `
        <div class="card" style="margin-bottom:0">
          <div class="card-head"><div class="head-icon"><i class="fa-solid fa-list-check"></i></div>
            <div><h3>نرخ موفقیت معیار‌ها — ${FORM__LABEL[bt.form] || bt.form}</h3>
            <div class="sub">${fa(bt.count)} تماس ارزیابی‌شده${bt.weak ? ` · ${fa(bt.weak)} معیار ضعیف (<100٪)` : ''}</div></div></div>
          <div class="table-wrap"><table class="tbl"><tbody>${rows}</tbody></table></div>
        </div>`;
    }).filter(Boolean).join('');

    return `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(400px,1fr));gap:14px;margin-bottom:16px">${cards}</div>`;
  }

  /* ---------- کارنامه: نقاط قوت / ضعف / بهبود ----------
   * همه‌چیز از همان داده‌ی پرونده و با قاعده‌ی ساده و قابل توضیح ساخته می‌شود:
   * نرخ موفقیت هر معیار (با حداقل ۳ ریت)، ردلاین، SLA، میانگین نمره‌ها و
   * روند ماه‌های آخر. هیچ متن دلبخواهی تولید نمی‌شود.
   */
  function scorecard(d) {
    const T = d.tickets, S = d.socials, Ph = d.calls;
    const bands = UI.scoreBands ? UI.scoreBands() : [90, 75, 60];
    const criteria = [];
    (Ph.byTypeRates || []).forEach((bt) => {
      (bt.rates || []).forEach((r) => {
        if (!r || r.total < 3 || r.successRate === '' || r.successRate == null) return;
        criteria.push({ form: bt.form, label: r.label || QCParse.labelOf(bt.form, r.key), rate: r.successRate, ok: r.ok, total: r.total });
      });
    });
    const strong = criteria.filter((c) => c.rate >= 90).sort((a, b) => b.rate - a.rate);
    const weak = criteria.filter((c) => c.rate < 75).sort((a, b) => a.rate - b.rate);
    /* اگر معیاری به ۹۰٪ نرسید، بهترین معیارهای بالای ۸۰٪ را به‌عنوان قوت نشان بده */
    const goodish = criteria.filter((c) => c.rate >= 80 && c.rate < 90).sort((a, b) => b.rate - a.rate).slice(0, 2);

    const all = T.rows.concat(S.rows, Ph.rows);
    const overall = d.finalScore == null ? '' : d.finalScore;
    const monthScores = (d.monthly && d.monthly.calls || []).filter((m) => m.avgScore !== '' && m.count >= 3)
      .slice(-4).map((m) => ({ month: m.monthFa || m.key, score: m.avgScore }));
    const trend = monthScores.length >= 2
      ? monthScores[monthScores.length - 1].score - monthScores[0].score : null;

    const goods = [], bads = [], fixes = [];
    const add = (list, text) => { if (list.length < 6) list.push(text); };

    /* --- قوت --- */
    if (overall !== '' && overall >= bands[1]) add(goods, `نمره نهایی وزنی ${fa(overall)} از ۱۰۰ — بالاتر از حد انتظار (${fa(bands[1])}).`);
    strong.slice(0, 4).forEach((c) => add(goods, `«${esc(c.label)}» با ${fa(c.rate)}٪ رعایت در ${fa(c.total)} ریت — نقطه‌ی قوت پایدار.`));
    if (trend != null && trend >= 5) add(goods, `روند نمره‌ی تماس در ${fa(monthScores.length)} ماه اخیر ${fa(Math.round(trend))} واحد رشد داشته است.`);
    if (!Ph.redlineCount && Ph.count >= 3) add(goods, `هیچ ردلاینی در ${fa(Ph.count)} ریت تماس ثبت نشده است.`);
    if (!T.redlineZero && T.count >= 3) add(goods, `تیکت‌ها بدون ردلاین ارزیابی شده‌اند (${fa(T.count)} ریت).`);
    if (S.slaReal !== '' && S.slaReal >= 85) add(goods, `SLA سوشال ${fa(S.slaReal)}٪ — پاسخ‌گویی به‌موقع.`);
    if (!goods.length && goodish.length) goodish.forEach((c) => add(goods, `«${esc(c.label)}» با ${fa(c.rate)}٪ رعایت — قابل تقویت تا سطح عالی.`));
    if (!goods.length && T.avgScore !== '' && T.avgScore >= bands[1]) add(goods, `میانگین نمره‌ی تیکت ${fa(T.avgScore)} — بالاتر از حد انتظار.`);
    if (!goods.length && S.avgScore !== '' && S.avgScore >= bands[1]) add(goods, `میانگین نمره‌ی سوشال ${fa(S.avgScore)} — بالاتر از حد انتظار.`);
    if (!goods.length && Ph.avgScore !== '' && Ph.avgScore >= bands[1]) add(goods, `میانگین نمره‌ی تماس ${fa(Ph.avgScore)} — بالاتر از حد انتظار.`);
    if (!goods.length && S.unanswered === 0 && S.count >= 3) add(goods, `همه‌ی ${fa(S.count)} پیام سوشال پاسخ داده شده‌اند.`);
    if (!goods.length) add(goods, 'هنوز داده‌ی کافی برای معرفی نقطه‌ی قوت در این بازه نیست؛ بازه را گسترده‌تر کنید.');

    /* --- ضعف --- */
    weak.slice(0, 4).forEach((c) => add(bads, `«${esc(c.label)}» فقط ${fa(c.rate)}٪ رعایت (${fa(c.ok)} از ${fa(c.total)}) — ضعیف‌ترین معیار این بازه.`));
    if (Ph.redlineCount) add(bads, `${fa(Ph.redlineCount)} ردلاین در ریت تماس؛ هر ردلاین یعنی نمره‌ی صفر روی همان تماس.`);
    if (T.redlineZero) add(bads, `${fa(T.redlineZero)} تیکت با ردلاین — نیاز به بازبینی روند بستن و پیگیری.`);
    if (S.slaReal !== '' && S.slaReal < 75) add(bads, `SLA سوشال ${fa(S.slaReal)}٪ — بخش قابل توجهی از پاسخ‌ها خارج از زمان مجاز.`);
    if (S.unanswered) add(bads, `${fa(S.unanswered)} سوشال بی‌پاسخ مانده است.`);
    if (trend != null && trend <= -5) add(bads, `روند نمره‌ی تماس در ماه‌های اخیر ${fa(Math.abs(Math.round(trend)))} واحد افت کرده است.`);
    if (overall !== '' && overall < bands[2]) add(bads, `نمره نهایی وزنی ${fa(overall)} پایین‌تر از حد مطلوب (${fa(bands[2])}) است.`);
    if (!bads.length) add(bads, 'در این بازه ضعف شاخصی دیده نمی‌شود؛ همان معیارهای بالای ۹۰٪ را حفظ کنید.');

    /* --- بهبود --- */
    weak.slice(0, 3).forEach((c) => add(fixes, `تمرین و بازبینی تماس روی «${esc(c.label)}»؛ هدف: رساندن رعایت به بالای ۸۵٪ در دوره‌ی بعد.`));
    if (Ph.redlineCount) add(fixes, 'بازخوانی علت هر ردلاین با کارشناس QC و ثبت اقدام اصلاحی برای همان لید.');
    if (T.redlineZero) add(fixes, 'قبل از بستن تیکت، چک‌لیست پیگیری و دلیل بستن را کامل کنید تا ردلاین تکرار نشود.');
    if (S.slaReal !== '' && S.slaReal < 85) add(fixes, 'کاهش زمان پاسخ سوشال؛ اولویت با پیام‌های نزدیک به مرز SLA.');
    if (monthScores.length >= 2 && trend != null && trend < 0) add(fixes, 'بررسی ماهانه‌ی نمره‌ها با تمرکز روی ماه‌های کاهشی و ثبت دلیل افت.');
    add(fixes, 'هدف دوره‌ی بعد: حفظ معیارهای بالای ۹۰٪ و رساندن ضعیف‌ترین معیار به حداقل ۸۰٪.');

    const grade = overall === '' ? { label: 'بدون نمره', cls: 'gray' }
      : overall >= bands[0] ? { label: 'عالی', cls: 'ok' }
        : overall >= bands[1] ? { label: 'خوب', cls: 'info' }
          : overall >= bands[2] ? { label: 'نیاز به بهبود', cls: 'warn' } : { label: 'ضعیف', cls: 'bad' };

    const col = (icon, title, items, cls) => `
      <div class="sc-col ${cls}">
        <div class="sc-col-head"><i class="fa-solid ${icon}"></i><b>${title}</b></div>
        <ul>${items.map((t) => `<li>${t}</li>`).join('')}</ul>
      </div>`;

    return `<div class="card scorecard">
      <div class="card-head"><div class="head-icon"><i class="fa-solid fa-award"></i></div>
        <div><h3>کارنامه‌ی عملکرد</h3><div class="sub">نمره نهایی: تماس ۴۵٪، موقعیتی ۲۵٪، تیکت ۱۵٪، پیام‌رسان ۱۵٪ · بازه باید با فایل خلاصه یکسان باشد</div></div>
        <div class="spacer"></div>
        <span class="badge ${grade.cls} sc-grade">${grade.label}${overall === '' ? '' : ' · ' + fa(overall)}</span>
      </div>
      <div class="card-pad" style="font-size:12px;line-height:2">${[['تماس',d.finalComponents.call],['موقعیتی',d.finalComponents.situational],['تیکت',d.finalComponents.ticket],['پیام‌رسان',d.finalComponents.social]].map(([label,value]) => `${label}: ${value === '' || value == null ? 'فاقد داده' : fa(value) + '٪'}`).join(' | ')}${d.finalScore == null ? ' — هیچ نمره معتبری وجود ندارد.' : ' — وزن اجزای بدون نمره به نسبت وزن اصلی بین اجزای موجود توزیع می‌شود.'}${d.situationalIssue ? ' هشدار موقعیتی: ' + esc(d.situationalIssue) + '؛ در صورت وجود داده فایل و بازه را بررسی کنید.' : ''}</div>
      <div class="sc-grid">
        ${col('fa-thumbs-up', 'نقاط قوت', goods, 'good')}
        ${col('fa-triangle-exclamation', 'نقاط ضعف', bads, 'bad')}
        ${col('fa-lightbulb', 'پیشنهاد بهبود', fixes, 'info')}
      </div>
    </div>`;
  }

  function situationalCard(d) {
    const rows = d.situationalRows || [];
    const body = rows.map(r => `<tr><td>${esc(FORM_TYPE_FA[r.formType] || r.formType)}</td><td>${esc(r.leadName || '—')}</td><td dir="ltr">${esc(r.leadPhone || '—')}</td><td dir="ltr">${fa(r.reviewDate || '—')}</td><td dir="ltr">${fa(r.callDate || '—')}</td><td>${r.values.map(v => `${esc(v.label)} (${esc(v.key)}): <b>${fa(v.value)}</b>`).join(' ؛ ')}</td></tr>`).join('');
    return `<div class="card" style="margin-bottom:16px"><div class="card-head"><div class="head-icon"><i class="fa-solid fa-list-check"></i></div><div><h3>جزئیات موقعیتی و شماره تماس‌ها</h3><div class="sub">فیلتر بر اساس تاریخ بررسی است، نه تاریخ تماس؛ این دو ممکن است متفاوت باشند. فقط مقدارهای ثبت‌شده نمایش داده می‌شوند؛ فایل خلاصه به‌تنهایی شماره ندارد.</div></div></div>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>فرم</th><th>لید</th><th>شماره</th><th>تاریخ بررسی (مبنای فیلتر)</th><th>تاریخ تماس</th><th>ستون‌های موقعیتی</th></tr></thead><tbody>${body || '<tr><td colspan="6">داده موقعیتی شماره‌دار یافت نشد؛ فایل خام همان دوره را مجدداً بارگذاری کنید.</td></tr>'}</tbody></table></div>
      ${!d.situationalSummaryMatched && !d._manualSituational ? '<div class="note">برای تطبیق دقیق ستون‌ها و نمره موقعیتی، فایل score_calc را با بازه دقیق این گزارش بارگذاری کنید.</div>' : ''}
      ${(d.missingSituational || []).length ? `<div class="note">در خلاصه برای این المان‌ها امتیاز ثبت شده اما ردیف شماره‌دار در فایل خام یافت نشد: ${d.missingSituational.map(esc).join('، ')}. فایل خام همان دوره و فرم را بررسی کنید.</div>` : ''}</div>`;
  }

  /* ---------- کارت ردلاین‌های کارشناس با علت ---------- */
  function redlineCard(redlineRows) {
    if (!Array.isArray(redlineRows) || !redlineRows.length) return '';
    return `<div class="card" style="margin-bottom:16px">
      <div class="card-head" style="border-color:rgba(248,113,113,.3)">
        <div class="head-icon" style="background:rgba(248,113,113,.12);color:#f87171"><i class="fa-solid fa-ban"></i></div>
        <div><h3>ردلاین‌ها (${fa(redlineRows.length)} مورد)</h3><div class="sub">علت و جزئیات هر ردلاین — کلیک روی لید = جستجو</div></div></div>
      <div class="table-wrap">
        <table class="tbl"><thead><tr><th>تاریخ</th><th>لید</th><th>نوع</th><th>نمره</th><th>علت ردلاین</th></tr></thead>
        <tbody>${redlineRows.map((r) => `<tr>
          <td dir="ltr">${fa(r.date || '—')}</td>
          <td>${esc(r.leadName || '—')}<div style="font-size:10px;color:var(--muted)" dir="ltr">${esc(r.leadPhone || '')}</div></td>
          <td><span class="tag-team">${FORM_TYPE_FA[r.formType] || r.formType}</span></td>
          <td>${r.score != null ? scorePill(r.score) : '—'}</td>
          <td style="font-size:12px;color:#fca5a5;max-width:300px">${esc(r.reason || '(ثبت نشده)')}${r.qcComment ? `<div style="font-size:10px;color:var(--muted);margin-top:2px">"${esc(r.qcComment)}"</div>` : ''}</td>
        </tr>`).join('')}</tbody></table></div></div>`;
  }

  function renderProfile(body, d, periodLabel) {
    const a = d.agent;
    const monthLine = periodLabel && periodLabel !== 'همه دوره‌ها' ? `<span class="tag-team" style="background:rgba(167,139,250,.12);color:#a78bfa;border-color:rgba(167,139,250,.3)"><i class="fa-regular fa-calendar"></i> ${esc(periodLabel)}</span>` : '<span class="tag-team">همه دوره‌ها</span>';
    const T = d.tickets, S = d.socials, Ph = d.calls;

    const allKeys = [...new Set([
      ...d.monthly.tickets.map(m => m.key),
      ...d.monthly.socials.map(m => m.key),
      ...d.monthly.calls.map(m => m.key)
    ])].sort();
    const mIdx = (arr, k) => arr.find(m => m.key === k);
    const labels = allKeys.map(k => {
      const m = mIdx(d.monthly.tickets, k) || mIdx(d.monthly.socials, k) || mIdx(d.monthly.calls, k);
      return m.monthFa;
    });

    const typeRows = Ph.byType.length
      ? Ph.byType.map(t => `<span class="tag-team">${FORM_TYPE_FA[t.type] || t.type}: ${fa(t.count)} تماس · میانگین ${t.avg === '' ? '—' : scorePill(t.avg)}</span>`).join(' ')
      : '<span class="tag-team" style="opacity:.5">دیتای ریت تماس برای این کارشناس یافت نشد</span>';

    body.innerHTML = `
      <div class="capture-title no-capture"></div>
      <div class="profile-system-brand"><img src="${esc((window.APP_SCRIPT_MODE || window.APP_LOCAL_FILE) && window.APP_SCRIPT_LOGO_DATA ? window.APP_SCRIPT_LOGO_DATA : 'logo.png')}" width="30" height="30" alt="لوگوی سامانه"><span>سامانه کنترل کیفیت CRM · گزارش عملکرد</span></div>
      <!-- شناسنامه -->
      <div class="card profile-identity" style="margin-bottom:16px">
        <div class="card-pad" style="display:flex;flex-wrap:wrap;gap:14px;align-items:center">
          <div style="width:56px;height:56px;border-radius:16px;background:linear-gradient(135deg,var(--brand),var(--violet));display:flex;align-items:center;justify-content:center;font-size:26px;color:#fff;flex-shrink:0">
            <i class="fa-solid fa-user"></i>
          </div>
          <div style="flex:1;min-width:180px">
            <div style="font-size:19px;font-weight:800">${esc(a.name)}</div>
            <div style="display:flex;gap:9px;flex-wrap:wrap;margin-top:7px">
              <span class="tag-team">${esc(QCParse.displayTeam(a.team))}</span>
              ${a.id === 0 ? '<span class="badge warn">در فایل‌های واردشده؛ در مدیریت کارشناسان ثبت نشده</span>' : ''}
              ${a.ext != null ? `<span class="badge gray"><i class="fa-solid fa-hashtag"></i> داخلی ${fa(a.ext)}</span>` : ''}
              <span class="badge ${a.active ? 'ok' : 'bad'}">${a.active ? 'فعال' : 'بایگانی'}</span>
              ${monthLine}
            </div>
          </div>
        </div>
      </div>

      ${d.situationalIssue ? `<div class="note" style="margin-bottom:12px"><b>علت نمایش خط تیره در موقعیتی:</b> ${esc(d.situationalIssue)}</div>` : ''}
      ${d._manualCall ? '' : !Ph.count ? '<div class="note" style="margin-bottom:12px">برای نمره ثابت، ریت تماس در این بازه یافت نشد؛ بازه، نام کارشناس و فایل خام واردشده را بررسی کنید.</div>' : !Ph.scoredCount ? '<div class="note" style="margin-bottom:12px">ریت تماس وجود دارد اما هیچ‌کدام نمره عددی معتبر ندارند؛ ستون score فایل و داده واردشده را بررسی کنید.</div>' : ''}
      <div class="profile-summary profile-score-summary">
        ${[['نمره کل',d.finalScore,'نمره وزنی از ۱۰۰',null],['المان‌های ثابت تماس',d.finalComponents.call,'وزن پایه ۴۵٪','call'],['المان‌های موقعیتی تماس',d.finalComponents.situational,'وزن پایه ۲۵٪','situational'],['نمره تیکت',d.finalComponents.ticket,'وزن پایه ۱۵٪','ticket'],['نمره پیام‌رسان',d.finalComponents.social,'وزن پایه ۱۵٪','social']].map(([label,value,weight,key]) => `<div class="summary-block"><small>${esc(label)}</small><strong>${value === '' || value == null ? '—' : fa(value)}</strong><small>${weight}${key && d.finalWeights && d.finalWeights[key] != null ? ' · وزن اعمال‌شده ' + fa(d.finalWeights[key]) + '٪' : ''}</small></div>`).join('')}
      </div>

      ${(T.count + S.count + Ph.count) === 0 ? `<div class="card" style="margin-bottom:16px;border-color:rgba(251,191,36,.35)">
        <div class="card-pad" style="display:flex;gap:12px;align-items:flex-start">
          <span style="font-size:20px;color:#fbbf24;line-height:1"><i class="fa-solid fa-circle-info"></i></span>
          <div style="flex:1">
            <b>در بازه‌ی «${esc(periodLabel)}» هیچ ریتی برای این کارشناس ثبت نشده است.</b>
            <div style="font-size:12px;color:var(--muted);margin-top:6px;line-height:1.9">
              دلیل معمول: بازه‌ی بالای صفحه روی ماه جاری است و داده‌ی این کارشناس برای ماه‌های قبل ثبت شده.
              برای دیدن همه‌ی سوابق، بازه‌ی سراسری را پاک کنید (فیلدهای «از/تا» خالی و «اعمال») یا از دکمه‌های بازه‌ی آماده، ماهِ موردنظر را انتخاب کنید.
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
              <button class="btn soft" id="pSeeAll"><i class="fa-solid fa-calendar-days"></i> نمایش همه‌ی تاریخ‌ها</button>
            </div>
          </div>
        </div></div>` : ''}
      ${scorecard(d)}
      ${situationalCard(d)}
      <div class="grid profile-source-kpis" style="grid-template-columns:repeat(auto-fit,minmax(240px,1fr));margin-bottom:16px">
        ${kpi('fa-ticket', 'ارزیابی تیکت', `${fa(T.count)}`,
          T.avgScore === '' ? '' : `میانگین ${scorePill(T.avgScore)}`, T.redlineZero > 0 ? 'warn' : '')}
        ${kpi('fa-comments', 'ارزیابی سوشال', `${fa(S.count)}`,
          `${S.slaReal === '' ? '' : 'SLA ' + fa(S.slaReal) + '٪'}${S.unanswered ? ' · عدم پاسخ ' + fa(S.unanswered) : ''}`,
          S.slaReal !== '' && S.slaReal < 70 ? 'warn' : '')}
        ${kpi('fa-headset', 'ریت تماس', `${fa(Ph.count)}`,
          Ph.avgScore === '' ? '' : `میانگین ${fa(Ph.avgScore)}${Ph.redlineCount ? ' · ردلاین ' + fa(Ph.redlineCount) : ''}`,
          Ph.redlineCount > 0 ? 'danger' : '')}
      </div>

      ${criteriaCard(Ph.byTypeRates)}
      ${redlineCard(Ph.redlineRows)}

      ${allKeys.length ? `
      <div class="card" style="margin-bottom:16px">
        <div class="card-head violet"><div class="head-icon"><i class="fa-solid fa-chart-line"></i></div>
          <div><h3>روند ماهانه نمره‌ها</h3><div class="sub">میانگین هر ماه شمسی به تفکیک منبع</div></div></div>
        <div class="chart-box" style="height:190px"><canvas id="pmChart"></canvas></div>
      </div>` : ''}

      <div class="history-stack">
        <div class="card full-row">
          <div class="card-head"><div class="head-icon"><i class="fa-solid fa-ticket"></i></div>
            <div><h3>سوابق تیکت (${fa(T.count)})</h3><div class="sub">جزئیات هر ریت همان‌جا باز است</div></div></div>
          <div class="table-wrap history-wrap">${ticketTable(T.rows)}</div>
        </div>
        <div class="card full-row">
          <div class="card-head teal"><div class="head-icon"><i class="fa-solid fa-comments"></i></div>
            <div><h3>سوابق سوشال (${fa(S.count)})</h3><div class="sub">SLA، زمان پاسخ و جزئیات هر بررسی</div></div></div>
          <div class="table-wrap history-wrap">${socialTable(S.rows)}</div>
        </div>
        <div class="card full-row">
          <div class="card-head violet"><div class="head-icon"><i class="fa-solid fa-headset"></i></div>
            <div><h3>سوابق ریت تماس (${fa(Ph.count)})</h3><div class="sub">همهٔ تماس‌ها در یک جدول؛ شمارهٔ هر ستون با نام المان بالای جدول مطابقت دارد. نقطه یعنی آن المان برای این ریت نیست.</div></div></div>
          <div class="card-pad history-types">${typeRows}</div>
          <div class="table-wrap history-wrap profile-call-wrap">${callTable(Ph.rows)}</div>
        </div>
      </div>

      ${(d.actions.length || true) ? `
      <div class="card" style="margin-top:16px">
        <div class="card-head"><div class="head-icon"><i class="fa-solid fa-clipboard-list"></i></div>
          <div><h3>اقدامات اصلاحی و توافقات؛ همه تاریخ‌ها (${fa(d.actions.length)})</h3>
          <div class="sub">${d.voiceCount ? `فایل‌های ویس: ${fa(d.voiceCount)} · ` : ''}فقط اقدامات ثبت‌شده در همین سامانه قابل تغییر وضعیت‌اند</div>
          </div>
          <div class="spacer"></div>
          <button class="btn success-soft" id="pAddAction"><i class="fa-solid fa-plus"></i> ثبت اقدام جدید</button>
        </div>
        <div id="pActionsWrap" class="card-pad" style="display:flex;flex-direction:column;gap:8px;max-height:300px;overflow-y:auto">
          ${d.actions.length ? d.actions.map(x => `
            <div class="action-row" style="display:flex;gap:10px;align-items:center;padding:9px;background:var(--panel-soft);border-radius:9px" data-id="${x.id || ''}" data-src="${esc(x.source)}">
              <span class="badge ${x.status === 'انجام شده' ? 'ok' : 'warn'} pStatus" style="cursor:${x.source === 'system' ? 'pointer' : 'default'}" title="${x.source === 'system' ? 'کلیک = تغییر وضعیت' : 'از پنل است — وضعیت را آن‌جا عوض کنید'}">${esc(x.status)}</span>
              <span style="flex:1">${esc(x.title)}</span>
              ${x.source === 'system' ? `<button class="btn ghost pDel" style="padding:4px 8px" title="حذف"><i class="fa-solid fa-trash"></i></button>` : `<span class="badge gray" style="font-size:10px">پنل</span>`}
              <span style="color:var(--muted);font-size:11px">${esc(x.date)}</span>
            </div>`).join('')
          : '<div style="color:var(--muted);text-align:center;padding:16px;font-size:12px">هنوز اقدامی ثبت نشده — تیکت‌گذر یا ریت اول را با «ثبت اقدام جدید» یادداشت کنید</div>'}
        </div>
      </div>` : ''}`;

    body.insertAdjacentHTML('beforeend', `<div class="profile-image-note">گزارش عملکرد ${esc(a.name)} · ${esc(periodLabel)}<br>مبنا: تاریخ بررسی هر ریت. نمره‌ی خالی صفر نیست؛ میانگین بر نمره‌های معتبر وزن‌دار است. 1 = رعایت، 0 = عدم رعایت، - = موضوعیت نداشته و خارج از مخرج نرخ؛ — = ثبت‌نشده. اقدام‌ها جدا از بازه‌ی ارزیابی‌اند.</div>`);
    bindCallRedlines($('#pCallHistory', body) || body, historyCalls);
    const seeAll = $('#pSeeAll', body);
    if (seeAll) seeAll.addEventListener('click', () => App.setDateRange({ from: '', to: '', preset: 'all' }));
    if (d.actions.length || true) {
      const wrap = $('#pActionsWrap', body);
      $('#pAddAction', body).addEventListener('click', () => {
        const title = prompt('عنوان اقدام اصلاحی را وارد کنید:');
        if (!title || !title.trim()) return;
        api.post('/api/actions', { agent: curAgent, title: title.trim() })
          .then((it) => {
            if (!wrap.querySelector('.action-row')) wrap.innerHTML = '';
            const div = document.createElement('div');
            div.className = 'action-row';
            div.style.cssText = 'display:flex;gap:10px;align-items:center;padding:9px;background:var(--panel-soft);border-radius:9px';
            div.dataset.id = it.id;
            div.dataset.src = 'system';
            div.innerHTML = `<span class="badge warn pStatus" style="cursor:pointer">انجام نشده</span>
              <span style="flex:1">${esc(it.title)}</span>
              <button class="btn ghost pDel" style="padding:4px 8px"><i class="fa-solid fa-trash"></i></button>
              <span style="color:var(--muted);font-size:11px">${esc(it.date)}</span>`;
            wrap.prepend(div);
            attachRowHandlers(div);
            toast.success('اقدام ثبت شد');
          })
          .catch((e) => toast.error(e.message));
      });

      function attachRowHandlers(row) {
        const id = +row.dataset.id, src = row.dataset.src;
        const badge = row.querySelector('.pStatus');
        const del = row.querySelector('.pDel');
        if (src !== 'system') return;
        if (badge) badge.addEventListener('click', () => {
          const next = badge.classList.contains('ok') ? 'انجام نشده' : 'انجام شده';
          api.put('/api/actions/' + id, { status: next })
            .then((it) => {
              badge.className = 'badge ' + (it.status === 'انجام شده' ? 'ok' : 'warn') + ' pStatus';
              badge.textContent = it.status;
              toast.success('وضعیت به "' + next + '" تغییر یافت');
            })
            .catch((e) => toast.error(e.message));
        });
        if (del) del.addEventListener('click', () => {
          if (!confirm('این اقدام برای همیشه حذف شود؟')) return;
          api.del('/api/actions/' + id)
            .then(() => { row.remove(); toast.success('حذف شد'); })
            .catch((e) => toast.error(e.message));
        });
      }

      $$('.action-row', wrap).forEach(attachRowHandlers);
    }

    if (allKeys.length) {
      const mkLine = (arr, color) => ({
        label: '', borderColor: color, backgroundColor: color + '33', tension: .35, pointRadius: 3,
        data: allKeys.map(k => { const m = mIdx(arr, k); return m && m.avgScore !== '' ? m.avgScore : null; })
      });
      App.chart($('#pmChart', body), {
        type: 'line',
        data: {
          labels,
          datasets: [
            Object.assign(mkLine(d.monthly.tickets, '#38bdf8'), { label: 'تیکت' }),
            Object.assign(mkLine(d.monthly.socials, '#a78bfa'), { label: 'سوشال' }),
            Object.assign(mkLine(d.monthly.calls, '#34d399'), { label: 'تماس' })
          ]
        },
        options: { responsive: true, maintainAspectRatio: false, spanGaps: true, plugins: { legend: { position: 'bottom' } }, scales: { y: { min: 0, max: 100 } } }
      });
    }
  }

  /* ------------------------------ اکسل ------------------------------ */
  function exportExcel() {
    if (!curData) return;
    const a = curData.agent;
    const rowsT = [['کد تیکت', 'تاریخ بررسی', 'تاریخ تیکت', 'q1', 'q2', 'q3', 'q4', 'ردلاین', 'نمره'], ...curData.tickets.rows.map(r => [r.ticketCode, r.reviewDate, r.ticketDate, r.q1, r.q2, r.q3, r.q4, r.redline, r.score])];
    const rowsS = [['تاریخ بررسی', 'وضعیت', 'شروع', 'پایان', 'دقیقه کاری', 'SLA', 'نمره'], ...curData.socials.rows.map(r => [r.reviewDate, r.responseStatus, r.receiveDate + ' ' + r.receiveTime, r.replyDate + ' ' + r.replyTime, r.durationMin, r.slaStatus, r.score])];
    const callSheets = ['tele', 'account', 'mlm'].map((form) => {
      const calls = curData.calls.rows.filter((r) => r.formType === form);
      const keys = QCReports.criteriaKeys(calls, form, QCParse);
      return { name: FORM_TYPE_FA[form].replace(/[\[\]:*?/\\]/g, '-'), rows: [
        ['لید', 'شماره تماس', 'نمره', ...keys.map((key) => QCParse.labelOf(form, key)), 'ردلاین', 'علت ردلاین', 'تایم مکالمه', 'زمان شنود', 'تاریخ بررسی'],
        ...calls.map((r) => [r.leadName, r.leadPhone, C.normalizeScore(r.score), ...keys.map((key) => C.normalizeTri((r.elements || {})[key])),
          QCReports.hasRedline(r, 'call') ? 1 : '-', r.redlineReason || '', r.callDuration || '', r.listeningTime || '', r.reviewDate])
      ] };
    }).filter((sheet) => sheet.rows.length > 1);
    window.QCExport.sheets(`${a.name} — پرونده`, [
      { name: 'خلاصه', rows: [['کارشناس', a.name], ['نمره کل', curData.finalScore], ['ثابت تماس', curData.finalComponents.call], ['موقعیتی', curData.finalComponents.situational], ['تیکت', curData.finalComponents.ticket], ['سوشال', curData.finalComponents.social]] },
      { name: 'تیکت', rows: rowsT }, { name: 'سوشال', rows: rowsS }, ...callSheets
    ]);
  }

  /* ------------------------------ PDF ------------------------------
   * PDF از همان تصویر کامل پرونده ساخته می‌شود تا متن فارسی درست بماند؛
   * کارنامه در یک صفحهٔ پیوسته قرار می‌گیرد.
   */
  async function exportPdf() {
    if (!curData || !profileBody) return;
    const button = $('#pPdf');
    const label = button ? button.innerHTML : '';
    if (button) { button.disabled = true; button.innerHTML = '<i class="fa-solid fa-circle-notch spin"></i> ساخت PDF…'; }
    try {
      App.charts.forEach((chart) => { if (chart.update) chart.update('none'); });
      const name = `${curData.agent.name} — کارنامه ${curData.scope.from || 'ابتدا'} تا ${curData.scope.to || 'انتها'}`;
      const out = await QCCapture.downloadPdf(profileBody, name, revealAll);
      toast.success(`فایل PDF آماده شد (${fa(out.pages)} صفحه)`);
    } catch (e) {
      toast.error(e.message);
    } finally {
      if (button && button.isConnected) { button.disabled = !curData; button.innerHTML = label; }
    }
  }

  /* با تغییر بازه، فهرست و پرونده‌ی باز هر دو تازه شوند (و پاپ‌آپ بسته نشود). */
  App.onDateRangeChange(async () => {
    await renderMaster();
    if (curAgent) await load(curAgent);
  });
  await renderMaster();
  if (arg && master.isConnected) await pickAgent(decodeURIComponent(arg));
}

App.register('portfolio', { title: 'پرونده کارشناس', render });
})();
