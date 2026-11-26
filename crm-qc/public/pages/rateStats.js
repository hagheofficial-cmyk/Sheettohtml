/* rateStats.js — «آمار ریت»: نمای جامع آمار ریت تماس برای مدیر و کارشناس QC
 *
 * این صفحه همه‌ی عددهای ریت تماس را در یک نگاه جمع می‌کند:
 *   ۱) KPIهای کلی (تعداد، میانگین، ردلاین، پوشش کارشناسان، کامنت، شنود)
 *   ۲) روند ماهانه‌ی نمره و تعداد ریت به تفکیک فرم (تله / اکانت / MLM)
 *   ۳) نرخ موفقیت هر المان به تفکیک فرم — مرتب از ضعیف‌ترین
 *   ۴) رتبه‌بندی کارشناسان با میانگین، تعداد و نرخ ردلاین
 *   ۵) جمع‌بندی تیم‌ها (میانگین و سهم هر تیم از کل ریت‌ها)
 *   ۶) خروجی اکسل از همین صفحه
 *
 * محاسبه در بک‌اند انجام می‌شود: `/api/calls/analysis?full=1` همان پاسخ
 * صفحه‌ی تحلیل ریت است، فقط با ماهانه و نرخ المان‌ها. اینجا فقط نمایش است.
 */
(function () {
'use strict';
const { C, $, $$, api, fa, esc, toast, scorePill, emptyState, scoreColorHex } = UI;

const FORM_FA = { tele: 'Telesales', account: 'تیم اکانت', mlm: 'MLM / BNPL' };
const FORMS = ['tele', 'account', 'mlm'];

function heatColor(rate) {
  if (rate == null) return 'background:rgba(30,41,59,.5);color:var(--muted)';
  if (rate >= 50) return 'background:rgba(248,113,113,.4);color:#fecaca';
  if (rate >= 25) return 'background:rgba(251,191,36,.32);color:#fde68a';
  if (rate >= 8) return 'background:rgba(251,146,60,.18);color:#fdba74';
  return 'background:rgba(52,211,153,.12);color:#6ee7b7';
}

async function render(root) {
  const st = App.state;
  const teamList = (st.teams || []).slice().sort();
  const F = { team: '' };

  root.innerHTML = `
    <div class="page-head">
      <div class="ph-ic"><i class="fa-solid fa-chart-pie"></i></div>
      <div>
        <h2>آمار ریت</h2>
        <p>نمای جامع آمار ریت تماس — روند ماهانه، نرخ موفقیت المان‌ها، رتبه‌بندی کارشناسان و جمع‌بندی تیم‌ها</p>
      </div>
      <div class="spacer"></div>
      <button class="btn success-soft no-print" id="rsXls"><i class="fa-solid fa-file-excel"></i> خروجی اکسل آمار</button>
    </div>

    <div class="card" style="margin-bottom:16px">
      <div class="filters plain">
        <div class="field grow-0"><label>تیم QC</label>
          <div class="tabs" id="rsTabs">${['', ...teamList].map((t, i) =>
            `<button data-t="${esc(t)}" class="${i === 0 ? 'active' : ''}"><i class="fa-solid ${i === 0 ? 'fa-layer-group' : 'fa-users'}"></i> ${i === 0 ? 'همه تیم‌ها' : esc(QCParse.displayTeam(t))}</button>`).join('')}</div>
        </div>
        <div class="field grow-0"><label>&nbsp;</label><button class="btn ghost" id="rsReset"><i class="fa-solid fa-rotate-right"></i> پاک‌سازی فیلتر</button></div>
      </div>
    </div>

    <div id="rsBody"><div class="loading-page"><div class="spinner"></div></div></div>`;

  const body = $('#rsBody', root);
  let loadId = 0, last = null;

  $('#rsTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-t]');
    if (!b) return;
    $$('#rsTabs button').forEach((x) => x.classList.toggle('active', x === b));
    F.team = b.dataset.t;
    load();
  });
  $('#rsReset').addEventListener('click', () => {
    F.team = '';
    $$('#rsTabs button').forEach((x, i) => x.classList.toggle('active', i === 0));
    load();
  });

  function kpi(icon, label, value, color, sub) {
    return `<div class="card analysis-stat"><div class="stat-icon" style="background:${color}18;color:${color}"><i class="fa-solid ${icon}"></i></div>
      <div><div class="stat-label">${label}</div><div class="stat-value">${value}</div>${sub ? `<div style="font-size:11px;color:var(--muted);margin-top:3px">${sub}</div>` : ''}</div></div>`;
  }

  /* --------------------------- روند ماهانه --------------------------- */
  function monthlySection(an) {
    const months = (an.monthly || []).slice().sort((a, b) => String(a.month).localeCompare(String(b.month)));
    if (!months.length) {
      return `<div class="card" style="margin-bottom:16px"><div class="card-head"><div class="head-icon"><i class="fa-solid fa-chart-area"></i></div>
        <div><h3>روند ماهانه ریت</h3><div class="sub">میانگین نمره و تعداد ریت در هر ماه شمسی</div></div></div>
        <div class="card-pad">${emptyState('fa-chart-area', 'در این بازه ریتی ثبت نشده', 'بازه‌ی تاریخ بالای صفحه را تغییر دهید یا فایل QC را وارد کنید.')}</div></div>`;
    }
    const label = (m) => {
      const j = C.parseDate(m + '/01');
      return j ? C.jalaliMonthLabel(j.jy, j.jm) : m;
    };
    return `<div class="card" style="margin-bottom:16px">
      <div class="card-head"><div class="head-icon"><i class="fa-solid fa-chart-area"></i></div>
        <div><h3>روند ماهانه ریت</h3><div class="sub">${fa(months.length)} ماه با داده — میانگین نمره و تعداد ریت هر ماه</div></div></div>
      <div class="chart-box" style="height:230px"><canvas id="rsMonthly"></canvas></div>
      <div class="table-wrap" style="max-height:240px;overflow-y:auto">
        <table class="tbl"><thead><tr><th>ماه</th><th>تعداد ریت</th><th>میانگین نمره</th><th>ردلاین</th><th>Telesales</th><th>اکانت</th><th>MLM</th></tr></thead>
        <tbody>${months.map((m) => `<tr>
          <td class="cell-main">${esc(label(m.month))}</td>
          <td><b>${fa(m.count)}</b></td>
          <td>${m.avgScore === '' ? '—' : scorePill(m.avgScore)}</td>
          <td>${m.redlines ? `<span class="badge bad">${fa(m.redlines)}</span>` : '<span class="badge gray">۰</span>'}</td>
          <td>${fa((m.forms || {}).tele || 0)}</td><td>${fa((m.forms || {}).account || 0)}</td><td>${fa((m.forms || {}).mlm || 0)}</td>
        </tr>`).join('')}</tbody></table>
      </div></div>`;
  }

  /* ------------------- نرخ موفقیت المان‌ها به تفکیک فرم ------------------- */
  function successSection(an) {
    const forms = FORMS.filter((ft) => an.elementRates && Array.isArray(an.elementRates[ft]) &&
      an.elementRates[ft].some((r) => r.total > 0));
    if (!forms.length) {
      return `<div class="card" style="margin-bottom:16px"><div class="card-head"><div class="head-icon"><i class="fa-solid fa-list-check"></i></div>
        <div><h3>نرخ موفقیت المان‌ها</h3><div class="sub">درصد رعایت هر معیار در بازه‌ی انتخاب‌شده</div></div></div>
        <div class="card-pad">${emptyState('fa-list-check', 'المانی با داده پیدا نشد', 'برای این تیم/بازه، ستون‌های المان در فایل QC خالی بوده‌اند.')}</div></div>`;
    }
    const cards = forms.map((ft) => {
      const rates = an.elementRates[ft].filter((r) => r.total > 0)
        .slice().sort((a, b) => (a.successRate === '' ? 101 : a.successRate) - (b.successRate === '' ? 101 : b.successRate));
      const total = rates.reduce((s, r) => s + r.total, 0);
      const weak = rates.filter((r) => r.successRate !== '' && r.successRate < 75).length;
      return `<div class="card" style="margin-bottom:0">
        <div class="card-head"><div class="head-icon"><i class="fa-solid fa-list-check"></i></div>
          <div><h3>${FORM_FA[ft]}</h3><div class="sub">${fa(rates.length)} المان · ${fa(total)} رعایت‌سنجی${weak ? ` · ${fa(weak)} المان زیر ۷۵٪` : ''}</div></div></div>
        <div class="table-wrap"><table class="tbl"><tbody>${rates.map((r) => {
          const rate = r.successRate === '' ? null : r.successRate;
          const bar = rate == null ? 'width:0%' : `width:${Math.max(0, Math.min(100, rate))}%;background:${scoreColorHex(rate)}`;
          return `<tr>
            <td style="font-size:12px">${esc(r.label)} <span style="color:var(--muted);font-size:10px">(${fa(r.ok)}/${fa(r.total)})</span></td>
            <td style="width:1%;white-space:nowrap">
              <div style="display:flex;align-items:center;gap:8px">
                <div style="flex:1;height:7px;min-width:110px;background:rgba(148,163,184,.12);border-radius:999px;overflow:hidden"><div style="${bar};height:100%"></div></div>
                <span style="width:44px;text-align:left;font-weight:600;font-size:12px">${rate == null ? '—' : fa(rate) + '٪'}</span>
              </div></td></tr>`;
        }).join('')}</tbody></table></div></div>`;
    }).join('');
    return `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(380px,1fr));gap:14px;margin-bottom:16px">${cards}</div>`;
  }

  /* ---------------------------- رتبه‌بندی ---------------------------- */
  function leaderSection(an) {
    const lb = (an.leaderboard || []).slice();
    if (!lb.length) {
      return `<div class="card" style="margin-bottom:16px"><div class="card-head"><div class="head-icon"><i class="fa-solid fa-ranking-star"></i></div>
        <div><h3>رتبه‌بندی کارشناسان</h3></div></div>
        <div class="card-pad">${emptyState('fa-user-slash', 'کارشناسی با ریت در این بازه نیست', 'بازه را گسترده‌تر کنید.')}</div></div>`;
    }
    const redlineRate = (x) => (x.count ? Math.round((x.redlines / x.count) * 1000) / 10 : '');
    return `<div class="card" style="margin-bottom:16px">
      <div class="card-head"><div class="head-icon"><i class="fa-solid fa-ranking-star"></i></div>
        <div><h3>رتبه‌بندی کارشناسان</h3><div class="sub">${fa(lb.length)} کارشناس · مرتب بر اساس میانگین نمره — کلیک = پرونده کامل</div></div></div>
      <div class="table-wrap" style="max-height:420px;overflow-y:auto">
        <table class="tbl"><thead><tr><th>#</th><th>کارشناس</th><th>تیم</th><th>تعداد ریت</th><th>میانگین</th><th>ردلاین</th><th>نرخ ردلاین</th></tr></thead>
        <tbody>${lb.map((x, i) => `<tr class="agent-row" data-agent="${esc(x.name)}" style="cursor:pointer" title="باز کردن پرونده ${esc(x.name)}">
          <td>${fa(i + 1)}</td>
          <td><span class="cell-main">${esc(x.name)}</span></td>
          <td><span class="tag-team">${esc(QCParse.displayTeam(x.team || '—'))}</span></td>
          <td><b>${fa(x.count)}</b></td>
          <td>${x.avgScore === '' ? '—' : scorePill(x.avgScore)}</td>
          <td>${x.redlines ? `<span class="badge bad">${fa(x.redlines)}</span>` : '<span class="badge gray">۰</span>'}</td>
          <td>${redlineRate(x) === '' ? '—' : fa(redlineRate(x)) + '٪'}</td>
        </tr>`).join('')}</tbody></table>
      </div></div>`;
  }

  /* ------------------------- جمع‌بندی تیم‌ها ------------------------- */
  function teamSection(an) {
    const groups = new Map();
    (an.leaderboard || []).forEach((x) => {
      const key = x.team || '—';
      if (!groups.has(key)) groups.set(key, { team: key, experts: 0, count: 0, scoreSum: 0, scoreN: 0, redlines: 0 });
      const g = groups.get(key);
      g.experts++;
      g.count += x.count || 0;
      if (x.avgScore !== '' && x.avgScore != null) { g.scoreSum += x.avgScore * (x.count || 0); g.scoreN += x.count || 0; }
      g.redlines += x.redlines || 0;
    });
    const list = [...groups.values()].map((g) => ({ ...g, avg: g.scoreN ? Math.round((g.scoreSum / g.scoreN) * 100) / 100 : '' }))
      .sort((a, b) => (b.avg === '' ? -1 : b.avg) - (a.avg === '' ? -1 : a.avg));
    if (!list.length) return '';
    const total = list.reduce((s, g) => s + g.count, 0) || 1;
    return `<div class="card" style="margin-bottom:16px">
      <div class="card-head teal"><div class="head-icon"><i class="fa-solid fa-people-group"></i></div>
        <div><h3>جمع‌بندی تیم‌ها</h3><div class="sub">میانگین و سهم هر تیم از کل ریت‌های بازه</div></div></div>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>تیم</th><th>کارشناس</th><th>تعداد ریت</th><th>میانگین</th><th>ردلاین</th><th>سهم از کل</th></tr></thead>
      <tbody>${list.map((g) => {
        const share = Math.round((g.count / total) * 1000) / 10;
        return `<tr>
          <td><span class="cell-main">${esc(QCParse.displayTeam(g.team))}</span></td>
          <td>${fa(g.experts)}</td><td><b>${fa(g.count)}</b></td>
          <td>${g.avg === '' ? '—' : scorePill(g.avg)}</td>
          <td>${g.redlines ? `<span class="badge bad">${fa(g.redlines)}</span>` : '<span class="badge gray">۰</span>'}</td>
          <td><div style="display:flex;align-items:center;gap:8px">
            <div style="flex:1;height:7px;min-width:90px;background:rgba(148,163,184,.12);border-radius:999px;overflow:hidden"><div style="width:${share}%;height:100%;background:var(--brand)"></div></div>
            <span style="font-size:11px;width:40px;text-align:left">${fa(share)}٪</span></div></td>
        </tr>`;
      }).join('')}</tbody></table></div></div>`;
  }

  /* ---------------------------- هیت‌مپ ---------------------------- */
  function heatmapSection(an) {
    const forms = FORMS.filter((ft) => an.heatmaps && an.heatmaps[ft] && an.heatmaps[ft].agents.length);
    if (!forms.length) return '';
    return forms.map((ft) => {
      const h = an.heatmaps[ft];
      return `<div class="card" style="margin-bottom:16px">
        <div class="card-head"><div class="head-icon"><i class="fa-solid fa-border-all"></i></div>
          <div><h3>ماتریس خطای کارشناس × معیار — ${FORM_FA[ft]}</h3>
          <div class="sub">هر خانه = درصد صفر آن معیار برای آن کارشناس</div></div></div>
        <div class="table-responsive"><table class="tbl" style="font-size:11px;min-width:${100 + h.labels.length * 70}px">
          <thead><tr><th style="min-width:140px">کارشناس</th><th>میانگین</th>
            ${h.labels.map((l) => `<th style="min-width:70px;writing-mode:vertical-rl;text-align:center;font-size:9px">${esc(l)}</th>`).join('')}</tr></thead>
          <tbody>${h.agents.map((a) => `<tr class="agent-row" data-agent="${esc(a.name)}" style="cursor:pointer" title="پرونده ${esc(a.name)}">
            <td><span class="cell-main">${esc(a.name)}</span><div style="font-size:10px;color:var(--muted)">${fa(a.count)} ریت</div></td>
            <td>${a.avg === '' ? '—' : scorePill(a.avg)}</td>
            ${a.cells.map((c) => `<td style="${heatColor(c ? c.errorRate : null)};text-align:center;border-radius:4px">${c ? fa(c.errorRate) + '٪' : '—'}</td>`).join('')}
          </tr>`).join('')}</tbody></table></div></div>`;
    }).join('');
  }

  function renderStats(an) {
    const k = an.kpis || {};
    last = an;
    const total = k.totalCalls || 0;
    /* byForm آرایه‌ای از {form,count,avgScore,redlines} است، نه شیء کلیددار */
    const byForm = Array.isArray(an.byForm) ? an.byForm : [];
    const byFormOf = (ft) => byForm.find((b) => b && b.form === ft) || {};
    const formChips = FORMS.map((ft) => {
      const b = byFormOf(ft);
      return b.count ? `<span class="tag-team">${FORM_FA[ft]}: ${fa(b.count)} · میانگین ${b.avgScore === '' || b.avgScore == null ? '—' : fa(b.avgScore)}</span>` : '';
    }).join(' ');

    body.innerHTML = `
      <div class="analysis-kpis">
        ${kpi('fa-phone-volume', 'تعداد ریت تماس', fa(total), '#38bdf8', formChips)}
        ${kpi('fa-star-half-stroke', 'میانگین نمره', k.avgScore === '' || k.avgScore == null ? '—' : fa(k.avgScore), '#34d399', total ? 'از ۱۰۰' : '')}
        ${kpi('fa-ban', 'ردلاین', fa(k.redlineCount || 0), '#f87171', total ? fa(Math.round(((k.redlineCount || 0) / total) * 1000) / 10) + '٪ تماس‌ها' : '')}
        ${kpi('fa-user-check', 'کارشناسان ارزیابی‌شده', fa(k.expertsWithData || 0), '#a78bfa')}
        ${kpi('fa-comment-dots', 'دارای کامنت QC', fa(k.withComment || 0), '#fbbf24')}
        ${kpi('fa-headphones', 'دارای زمان شنود', fa(k.listeningCalls || 0), '#f472b6')}
      </div>
      ${monthlySection(an)}
      ${successSection(an)}
      ${leaderSection(an)}
      ${teamSection(an)}
      ${heatmapSection(an)}`;

    /* نمودار روند (اگر داده باشد) */
    const canvas = $('#rsMonthly', body);
    if (canvas) {
      const months = (an.monthly || []).slice().sort((a, b) => String(a.month).localeCompare(String(b.month)));
      App.chart(canvas, {
        type: 'bar',
        data: {
          labels: months.map((m) => { const j = C.parseDate(m.month + '/01'); return j ? C.jalaliMonthLabel(j.jy, j.jm) : m.month; }),
          datasets: [
            { type: 'bar', label: 'تعداد ریت', data: months.map((m) => m.count), backgroundColor: 'rgba(56,189,248,.45)', yAxisID: 'y1', borderRadius: 5 },
            { type: 'line', label: 'میانگین نمره', data: months.map((m) => (m.avgScore === '' ? null : m.avgScore)), borderColor: '#34d399', backgroundColor: '#34d39944', tension: .35, spanGaps: true, yAxisID: 'y' }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom' } },
          scales: { y: { min: 0, max: 100, position: 'right' }, y1: { min: 0, position: 'left', grid: { drawOnChartArea: false } } }
        }
      });
    }

    $$('.agent-row', body).forEach((row) => row.addEventListener('click', (e) => {
      e.stopPropagation();
      const name = row.dataset.agent;
      if (name) location.hash = '#/portfolio/' + encodeURIComponent(name);
    }));
  }

  async function load() {
    const request = ++loadId;
    if (!body.isConnected) return;
    last = null;
    App.clearCharts();
    body.innerHTML = '<div class="loading-page"><div class="spinner"></div></div>';
    const p = new URLSearchParams();
    p.set('full', '1');
    if (F.team) p.set('team', F.team);
    try {
      const an = await api.get('/api/calls/analysis?' + p.toString());
      if (request !== loadId || !body.isConnected) return;
      renderStats(an);
    } catch (e) {
      if (request !== loadId || !body.isConnected) return;
      body.innerHTML = `<div class="card">${emptyState('fa-triangle-exclamation', 'خطا در آمار ریت', esc(e.message))}</div>`;
      toast.error(e.message);
    }
  }

  $('#rsXls').addEventListener('click', async (e) => {
    const an = last;
    if (!an) return toast.info('ابتدا آمار بارگذاری شود');
    const btn = e.currentTarget, label = btn.innerHTML;
    btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-circle-notch spin"></i> آماده‌سازی…';
    try {
      const sheets = [
        { name: 'KPI', rows: [
          ['شاخص', 'مقدار'],
          ['تعداد ریت تماس', an.kpis.totalCalls || 0],
          ['میانگین نمره', an.kpis.avgScore === '' ? '' : an.kpis.avgScore],
          ['ردلاین', an.kpis.redlineCount || 0],
          ['کارشناسان ارزیابی‌شده', an.kpis.expertsWithData || 0],
          ['دارای کامنت QC', an.kpis.withComment || 0],
          ['دارای زمان شنود', an.kpis.listeningCalls || 0]
        ] },
        { name: 'روند ماهانه', rows: [
          ['ماه', 'تعداد ریت', 'میانگین', 'ردلاین', 'Telesales', 'اکانت', 'MLM'],
          ...(an.monthly || []).map((m) => [m.month, m.count, m.avgScore === '' ? '' : m.avgScore, m.redlines,
            (m.forms || {}).tele || 0, (m.forms || {}).account || 0, (m.forms || {}).mlm || 0])
        ] },
        { name: 'رتبه‌بندی', rows: [
          ['رتبه', 'کارشناس', 'تیم', 'تعداد ریت', 'میانگین', 'ردلاین'],
          ...(an.leaderboard || []).map((x, i) => [i + 1, x.name, x.team, x.count, x.avgScore === '' ? '' : x.avgScore, x.redlines])
        ] },
        { name: 'ردلاین‌ها', rows: [
          ['کارشناس', 'تاریخ', 'فرم', 'نمره', 'علت', 'لید'],
          ...(an.redlines || []).map((r) => [r.expertName, r.date, FORM_FA[r.formType] || r.formType, r.score, r.reason, r.leadName])
        ] }
      ];
      for (const ft of FORMS) {
        const rates = (an.elementRates && an.elementRates[ft]) || [];
        if (!rates.some((r) => r.total > 0)) continue;
        sheets.push({ name: FORM_FA[ft] + ' - المان‌ها', rows: [
          ['المان', 'رعایت شده', 'عدم رعایت', 'موضوعیت نداشته', 'مجموع', 'نرخ موفقیت٪'],
          ...rates.filter((r) => r.total > 0).map((r) => [r.label, r.ok, r.bad, r.na || 0, r.total, r.successRate === '' ? '' : r.successRate])
        ] });
      }
      window.QCExport.sheets('آمار ریت تماس', sheets);
      toast.success('اکسل آمار ریت دانلود شد (' + fa(sheets.length) + ' شیت)');
    } finally {
      btn.disabled = false; btn.innerHTML = label;
    }
  });

  App.onDateRangeChange(load);
  await load();
}

App.register('rate-stats', { title: 'آمار ریت', render });
})();
