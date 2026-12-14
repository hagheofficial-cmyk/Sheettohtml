/* Executable Apps Script compatibility test: exercises the generated server bundle with Sheet stubs. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

class FakeRange {
  constructor(sheet, row, col, rows, cols) { Object.assign(this, { sheet, row, col, rows, cols }); }
  setValues(values) {
    for (let r = 0; r < values.length; r++) {
      for (let c = 0; c < values[r].length; c++) {
        this.sheet.ensureCell(this.row - 1 + r, this.col - 1 + c);
        let value = values[r][c];
        if (this.sheet.simulateDateCoercion && typeof value === 'string' && /^1[0-6]\d{2}\/\d{2}\/\d{2}$/.test(value) && this.sheet.formats.get(`${this.row+r}:${this.col+c}`) !== '@') {
          const [year,month,day]=value.split('/').map(Number);
          value = new Date(Date.UTC(year,month-1,day-9));
        }
        this.sheet.data[this.row - 1 + r][this.col - 1 + c] = value;
      }
    }
    return this;
  }
  getValues() {
    const out = [];
    for (let r = 0; r < this.rows; r++) {
      const line = [];
      for (let c = 0; c < this.cols; c++) {
        const actual = this.sheet.data[this.row - 1 + r] || [];
        line.push(actual[this.col - 1 + c] == null ? '' : actual[this.col - 1 + c]);
      }
      out.push(line);
    }
    return out;
  }
  getValue() { return this.getValues()[0][0]; }
  setValue(value) { return this.setValues([[value]]); }
  setNumberFormat(format) {
    for (let r=0;r<this.rows;r++) for (let c=0;c<this.cols;c++) this.sheet.formats.set(`${this.row+r}:${this.col+c}`,format);
    return this;
  }
  setFontWeight() { return this; }
  setBackground() { return this; }
  setFontColor() { return this; }
}

class FakeSheet {
  constructor(name) { this.name = name; this.data = []; this.frozen = 0; this.calls = 0; this.formats = new Map(); }
  getName() { return this.name; }
  ensureCell(row, col) {
    while (this.data.length <= row) this.data.push([]);
    while (this.data[row].length <= col) this.data[row].push('');
  }
  getLastRow() {
    for (let i = this.data.length - 1; i >= 0; i--) if (this.data[i].some(value => value !== '' && value != null)) return i + 1;
    return 0;
  }
  getLastColumn() { return Math.max(0, ...this.data.map(row => row.reduce((last, value, i) => value !== '' && value != null ? i + 1 : last, 0))); }
  getRange(row, col, rows = 1, cols = 1) { this.calls++; return new FakeRange(this, row, col, rows, cols); }
  getDataRange() { this.calls++; return this.getRangeNoCount(1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
  getRangeNoCount(row, col, rows, cols) { return new FakeRange(this, row, col, rows, cols); }
  clearContents() { this.calls++; this.data = []; return this; }
  deleteRows(row, count) { this.calls++; this.data.splice(row - 1, count); return this; }
  setFrozenRows(rows) { this.frozen = rows; return this; }
  autoResizeColumns() { return this; }
}

class FakeSpreadsheet {
  constructor() { this.id = 'spreadsheet-test'; this.sheets = new Map(); }
  getId() { return this.id; }
  getSheetByName(name) { return this.sheets.get(name) || null; }
  getSheets() { return [...this.sheets.values()]; }
  insertSheet(name) { const sheet = new FakeSheet(name); this.sheets.set(name, sheet); return sheet; }
}

/* TTL-aware stand-in for CacheService with a clock the test can fast-forward. */
class FakeClock {
  constructor() { this.offset = 0; }
  now() { return Date.now() + this.offset; }
  advance(ms) { this.offset += ms; return this; }
}

class FakeCache {
  constructor(clock) { this.clock = clock; this.values = new Map(); this.puts = 0; this.hits = 0; this.misses = 0; }
  live(key) {
    const entry = this.values.get(key);
    if (!entry) return null;
    if (entry.expiresAt && this.clock.now() > entry.expiresAt) { this.values.delete(key); return null; }
    return entry.value;
  }
  get(key) { const value = this.live(key); value == null ? this.misses++ : this.hits++; return value; }
  getAll(keys) {
    const out = {};
    keys.forEach(key => {
      const value = this.live(key);
      if (value == null) this.misses++; else { this.hits++; out[key] = value; }
    });
    return out;
  }
  put(key, value, ttlSeconds) {
    this.puts++;
    this.values.set(key, { value: String(value), expiresAt: ttlSeconds ? this.clock.now() + ttlSeconds * 1000 : 0 });
  }
  putAll(values, ttlSeconds) { Object.keys(values).forEach(key => this.put(key, values[key], ttlSeconds)); }
  remove(key) { this.values.delete(key); }
}

function createAppsScriptContext() {
  const spreadsheet = new FakeSpreadsheet();
  const properties = new Map();
  const clock = new FakeClock();
  const cache = new FakeCache(clock);
  const triggers = [];
  let uuid = 0;
  const context = {
    console,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => spreadsheet,
      openById: id => { assert.equal(id, spreadsheet.id); return spreadsheet; },
      getUi: () => ({ createMenu: () => ({ addItem() { return this; }, addSeparator() { return this; }, addToUi() {} }) })
    },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: key => properties.get(key) || null,
      setProperty: (key, value) => { properties.set(key, String(value)); return this; }
    }) },
    CacheService: { getScriptCache: () => cache },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: {
      getUuid: () => `a1b2c3d4-e5f6-4a7b-8c9d-${String(++uuid).padStart(12, '0')}`,
      base64Encode: value => Buffer.from(value).toString('base64'),
      newBlob: value => ({ getBytes: () => Buffer.from(value) }),
      formatDate: date => date.toISOString(),
      /* Apps Script real digest: signed bytes, exactly like the Java-backed API */
      DigestAlgorithm: { SHA_256: 'SHA_256', MD5: 'MD5' },
      Charset: { UTF_8: 'UTF_8' },
      computeDigest: (algorithm, value) => Array.from(
        crypto.createHash(String(algorithm).indexOf('MD5') >= 0 ? 'md5' : 'sha256').update(String(value), 'utf8').digest(),
        (byte) => (byte > 127 ? byte - 256 : byte))
    },
    Session: { getScriptTimeZone: () => 'UTC' },
    ScriptApp: {
      getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/test/exec' }),
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: trigger => { const at = triggers.indexOf(trigger); if (at >= 0) triggers.splice(at, 1); },
      newTrigger: handler => ({
        forSpreadsheet: () => ({
          onChange: () => ({ create: () => triggers.push({ handler, getHandlerFunction: () => handler }) }),
          onEdit: () => ({ create: () => triggers.push({ handler, getHandlerFunction: () => handler }) })
        })
      })
    },
    HtmlService: {
      createHtmlOutput: value => ({ content: value, setTitle(title) { this.title = title; return this; },
        addMetaTag() { return this; }, setFaviconUrl(url) { this.favicon = url; return this; } }),
      createHtmlOutputFromFile: name => ({ getContent: () => `<html data-file="${name}"></html>` })
    }
  };
  vm.createContext(context);
  const source = fs.readFileSync(path.join(__dirname, '..', 'apps-script-full', 'Code.gs'), 'utf8');
  vm.runInContext(source, context, { filename: 'Code.gs', timeout: 10000 });
  return { context, spreadsheet, cache, clock, triggers, properties };
}

function useTestAdmin(context) {
  context.createFirstAdmin_('مدیر سیستم', 'admin-1234-long');
  const raw = context.crmqcApi;
  const login = raw('POST', '/api/auth/login', { name: 'مدیر سیستم', password: 'admin-1234-long' });
  assert.equal(login.status, 200, JSON.stringify(login.data));
  context.crmqcApi = (method, url, body, token) => raw(method, url, body, token === undefined ? login.data.token : token);
  return login.data.token;
}

test('standalone Apps Script creates per-dataset tabs and uses them as the live API database', () => {
  const { context, spreadsheet, cache, clock, triggers, properties } = createAppsScriptContext();
  const setup = context.setupStandaloneApp_();
  assert.equal(setup.ok, true);
  assert.equal(setup.seeded, true);
  for (const name of ['Agents', 'Tickets', 'Socials', 'Calls', 'QC_Agents', 'Actions', 'Reminders', 'Settings', 'Lists', 'Meta']) {
    assert.ok(spreadsheet.getSheetByName(name), `missing ${name} tab`);
  }
  // Setup installs exactly one onChange trigger that keeps cached reads honest.
  assert.deepEqual(triggers.map(trigger => trigger.handler), ['crmqcOnSheetChange', 'crmqcOnSheetChange']);
  context.setupStandaloneApp_();
  assert.deepEqual(triggers.map(trigger => trigger.handler), ['crmqcOnSheetChange', 'crmqcOnSheetChange'], 'trigger must not be duplicated');

  useTestAdmin(context);
  const bootstrap = context.crmqcApi('GET', '/api/bootstrap', {});
  assert.equal(bootstrap.status, 200, bootstrap.data && bootstrap.data.error);
  assert.equal(bootstrap.data.agents.length, setup.counts.agents);
  const agent = bootstrap.data.agents[0];
  const ticket = context.crmqcApi('POST', '/api/tickets', {
    qcAgent: bootstrap.data.qcAgents[0],
    reviewDate: '1405/06/01', ticketDate: '1405/06/01',
    agentName: agent.name, team: agent.team, ticketCode: 'GAS-TEST-1',
    q1: '1', q2: '1', q3: '0', q4: '1', redline: '0', comment: 'test'
  });
  assert.equal(ticket.status, 200, ticket.data && ticket.data.error);
  assert.equal(ticket.data.id, 1);
  const ticketSheet = spreadsheet.getSheetByName('Tickets');
  assert.equal(ticketSheet.data.length, 2);
  assert.ok(ticketSheet.data[0].includes('ticketCode'));
  assert.ok(ticketSheet.data[1].includes('GAS-TEST-1'));
  const listed = context.crmqcApi('GET', '/api/tickets?per=15', {});
  assert.equal(listed.status, 200);
  assert.equal(listed.data.total, 1);
  assert.equal(listed.data.rows[0].ticketCode, 'GAS-TEST-1');

  const social = context.crmqcApi('POST', '/api/socials', {
    reviewDate: '1405/06/01', qcAgent: bootstrap.data.qcAgents[0],
    receiveDate: '1405/06/01', replyDate: '1405/06/01', agentName: agent.name,
    team: agent.team, messenger: 'واتساپ', receiveTime: '10:00', replyTime: '10:25',
    responseStatus: 'پاسخ داده شده', delayReason: '', reasonVerdict: 'کافی',
    qSla: '1', qFollow: '1', qClosing: '1', qTone: '1', comment: 'test'
  });
  assert.equal(social.status, 200, social.data && social.data.error);
  assert.equal(spreadsheet.getSheetByName('Socials').data.length, 2);
  const dataStatus = context.crmqcApi('GET', '/api/data/status', {});
  assert.equal(dataStatus.status, 200);
  assert.equal(dataStatus.data.tickets, 1);
  assert.equal(dataStatus.data.socials, 1);

  // Cached reads: repeated GETs must not touch the spreadsheet at all.
  const readCalls = () => spreadsheet.getSheets().reduce((total, sheet) => total + sheet.calls, 0);
  const before = readCalls();
  for (let i = 0; i < 5; i++) assert.equal(context.crmqcApi('GET', '/api/bootstrap', {}).status, 200);
  assert.equal(readCalls(), before, 'cached GETs must not re-read the tabs');
  assert.ok(cache.hits > 0, 'snapshot cache should be serving reads');

  // A direct spreadsheet edit is picked up as soon as the onChange trigger fires.
  const before0 = properties.get('QC_GAS_REV');
  const agentsSheet = spreadsheet.getSheetByName('Agents');
  const headers = agentsSheet.data[0];
  const manual = Array(headers.length).fill('');
  manual[headers.indexOf('id')] = 900;
  manual[headers.indexOf('name')] = 'Manual Sheet Agent';
  manual[headers.indexOf('team')] = 'Manual Team';
  manual[headers.indexOf('active')] = true;
  agentsSheet.data.push(manual);
  clock.advance(31000); // the app's own "self write" marker has expired by now
  context.crmqcOnSheetChange_();
  assert.notEqual(properties.get('QC_GAS_REV'), before0, 'external edit must bump the revision');
  const afterEdit = context.crmqcApi('GET', '/api/agents', {});
  assert.equal(afterEdit.status, 200);
  assert.ok(afterEdit.data.some(row => row.name === 'Manual Sheet Agent'));

  // Without the trigger (e.g. it was never installed) the manual refresh works too.
  const stale = Array(headers.length).fill('');
  stale[headers.indexOf('id')] = 901;
  stale[headers.indexOf('name')] = 'Refreshed Sheet Agent';
  stale[headers.indexOf('team')] = 'Manual Team';
  stale[headers.indexOf('active')] = true;
  agentsSheet.data.push(stale);
  const cachedRead = context.crmqcApi('GET', '/api/agents', {});
  assert.ok(!cachedRead.data.some(row => row.name === 'Refreshed Sheet Agent'), 'unchanged revision serves the snapshot');
  const refreshed = context.refreshFromSheet_();
  assert.equal(refreshed.ok, true);
  const afterRefresh = context.crmqcApi('GET', '/api/agents', {});
  assert.ok(afterRefresh.data.some(row => row.name === 'Refreshed Sheet Agent'));

  // Writes still land as minimal patches: appending a ticket touches only the tail.
  const tickets = spreadsheet.getSheetByName('Tickets');
  const tailCalls = tickets.calls;
  const second = context.crmqcApi('POST', '/api/tickets', {
    qcAgent: bootstrap.data.qcAgents[0],
    reviewDate: '1405/06/02', ticketDate: '1405/06/02',
    agentName: agent.name, team: agent.team, ticketCode: 'GAS-TEST-2',
    q1: '1', q2: '1', q3: '1', q4: '1', redline: '0', comment: 'append'
  });
  assert.equal(second.status, 200, second.data && second.data.error);
  assert.equal(tickets.data.length, 3);
  assert.ok(tickets.data[2].includes('GAS-TEST-2'));
  assert.ok(tickets.calls - tailCalls <= 4, 'append must not rewrite the whole tab');
  assert.ok(tickets.data[0].includes('ticketCode'), 'header row must survive the patch write');
  // The write republished its snapshot, so the next read is a cache hit again.
  const afterWrite = readCalls();
  assert.equal(context.crmqcApi('GET', '/api/data/status', {}).data.tickets, 2);
  assert.equal(readCalls(), afterWrite, 'write-through cache must serve the following read');
  // Cache TTL expiry simply falls back to reading the tabs.
  clock.advance((600 + 60) * 1000);
  assert.equal(context.crmqcApi('GET', '/api/data/status', {}).data.tickets, 2);
});

/* همان قابلیت‌های جدید، اما روی باندل مستقل Apps Script (بدون سرور Node). */
test('standalone Apps Script: ورود با رمز، دسترسی هر کارشناس QC، ماه مالی، تب المان‌ها و صفحه‌ی گزارش تماس', () => {
  const { context, spreadsheet, properties, cache, clock } = createAppsScriptContext();
  const setup = context.setupStandaloneApp_();
  assert.equal(setup.ok, true);
  const api = (method, url, body, token) => context.crmqcApi(method, url, body || {}, token);
  const C = require('../shared/calc');
  const t = C.todayJalali(), pm = C.jalaliMonthAdd(t.jy, t.jm, -1);
  const cur = C.jalaliMonthRange(t.jy, t.jm), prev = C.jalaliMonthRange(pm.jy, pm.jm);
  const months = [
    { name: 'دوره قبل', from: C.formatJalali(prev.from), to: C.formatJalali(prev.to) },
    { name: 'دوره جاری', from: C.formatJalali(cur.from), to: C.formatJalali(cur.to) }
  ];
  /* تاریخ رکورد نمونه از «ماه جاری» گرفته می‌شود، نه یک ماه ثابت؛ تب Fiscal_Months
   * هم نسبت به همین امروز ساخته می‌شود، پس تست در هر ماه میلادی/شمسی سبز می‌ماند. */
  const sampleDay = C.formatJalali(cur.from);
  const sampleMonth = sampleDay.slice(0, 7);
  const ticketFor = (agentName, team, code, qcAgent) => ({
    qcAgent: qcAgent, reviewDate: sampleDay, ticketDate: sampleDay,
    agentName: agentName, team: team, ticketCode: code,
    q1: '1', q2: '1', q3: '0', q4: '1', redline: '0', comment: 'gas'
  });
  const sheet = (name) => {
    const found = spreadsheet.getSheetByName(name);
    assert.ok(found, 'تب ' + name + ' ساخته شده است');
    return { tab: found, head: found.data[0], rows: found.data.slice(1), col: (row, key) => row[found.data[0].indexOf(key)] };
  };

  /* No unauthenticated access or public first-admin setup. */
  const openBoot = api('GET', '/api/bootstrap');
  assert.equal(openBoot.status, 200);
  assert.equal(openBoot.data.auth.required, true);
  assert.equal(openBoot.data.agents.length, 0);
  assert.equal(api('POST', '/api/auth/setup', { name: 'intruder', password: 'intruder-long-password' }).status, 403);
  context.createFirstAdmin_('مدیر سیستم', 'admin-1234-long');
  const made = api('POST', '/api/auth/login', { name: 'مدیر سیستم', password: 'admin-1234-long' });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const adminToken = made.data.token;
  const agents = api('GET', '/api/bootstrap', {}, adminToken).data.agents;
  assert.ok(agents.length > 5);
  const target = agents[0], other = agents[1];
  assert.notEqual(target.ext, other.ext);

  const lockedBoot = api('GET', '/api/bootstrap');
  assert.equal(lockedBoot.data.auth.required, true);
  assert.equal(lockedBoot.data.agents.length, 0, 'پیش از ورود داده‌ای از شیت لو نمی‌رود');
  assert.equal(lockedBoot.data.counts.tickets, 0);
  assert.deepEqual([...lockedBoot.data.auth.accounts], []);
  assert.equal(api('POST', '/api/auth/login', { name: 'مدیر سیستم', password: 'wrong' }).status, 401);
  assert.equal(api('GET', '/api/settings', {}, 'not-a-token').status, 401);

  /* ۳) رمز hash‌شده روی تب QC_Users می‌نشیند (بدون افشا) */
  const users = sheet('QC_Users');
  /* ستون‌های اصلی طبق QC_GAS_SCHEMAS؛ کلیدهای اضافه‌ی ردیف‌ها (مثل updatedAt) هم حفظ می‌شوند */
  assert.deepEqual([...users.head].slice(0, 9), ['id', 'name', 'password', 'role', 'active', 'exts', 'agents', 'teams', 'note']);
  assert.equal(users.rows.length, 1);
  assert.equal(users.col(users.rows[0], 'name'), 'مدیر سیستم');
  assert.ok(String(users.col(users.rows[0], 'password')).indexOf('sha256$') === 0, 'رمز به‌صورت اثر انگشت ذخیره می‌شود');
  const adminBoot = api('GET', '/api/bootstrap', {}, adminToken);
  assert.equal(adminBoot.data.agents.length, agents.length, 'مدیر همه‌ی کارشناسان را می‌بیند');
  assert.equal(adminBoot.data.qcUsers[0].password, '••••••');

  /* ۴) تعریف کارشناس QC با داخلی یک کارشناس مشخص */
  const created = api('POST', '/api/qc-users',
    { name: 'مبینا', password: 'qc-1234-longer', role: 'qc', active: true, exts: String(target.ext) }, adminToken);
  assert.equal(created.status, 200, JSON.stringify(created.data));
  assert.deepEqual([...created.data.user.exts], [String(target.ext)]);
  assert.equal(sheet('QC_Users').rows.length, 2, 'کاربر دوم روی تب نوشته شد');

  /* ۵) ورود کارشناس QC → داده‌ی محدودشده و APIهای مدیریتی بسته */
  const qcLogin = api('POST', '/api/auth/login', { name: 'مبینا', password: 'qc-1234-longer' });
  assert.equal(qcLogin.status, 200);
  const qcToken = qcLogin.data.token;
  const qcBoot = api('GET', '/api/bootstrap', {}, qcToken);
  assert.deepEqual([...qcBoot.data.agents].map((a) => a.name), [target.name], 'فقط کارشناس مجاز');
  assert.equal(qcBoot.data.qcUsers, undefined);
  assert.equal(qcBoot.data.auth.admin, false);
  for (const url of ['/api/settings', '/api/criteria', '/api/qc-users', '/api/elements', '/api/fiscal-months']) {
    assert.equal(api('GET', url, {}, qcToken).status, 403, url + ' برای کارشناس QC بسته است');
  }
  assert.equal(api('GET', '/api/data/status', {}, qcToken).status, 200, 'شمارنده‌های صفحه برای QC باز است');

  const denied = api('POST', '/api/tickets', ticketFor(other.name, other.team, 'GAS-DENY', 'مبینا'), qcToken);
  assert.equal(denied.status, 403);
  assert.ok(denied.data.error.includes('دسترسی ندارید'), denied.data.error);
  const allowed = api('POST', '/api/tickets', ticketFor(target.name, target.team, 'GAS-OK', 'مبینا'), qcToken);
  assert.equal(allowed.status, 200, JSON.stringify(allowed.data));
  const tickets = sheet('Tickets');
  assert.ok(tickets.rows.some((row) => row.includes('GAS-OK')), 'رکورد مجاز روی تب Tickets نوشته شد');
  assert.ok(!tickets.rows.some((row) => row.includes('GAS-DENY')), 'رکورد غیرمجاز نوشته نمی‌شود');
  assert.equal(api('GET', '/api/tickets?per=15', {}, qcToken).data.total, 1);

  /* ۶) کش تحلیل برای کاربر محدودشده کلید جدا دارد و با نوشتن باطل می‌شود */
  assert.ok(cache.hits > 0, 'خواندن‌ها از کش سرو می‌شوند');
  const qcRead = api('GET', '/api/tickets?per=15', {}, qcToken);
  assert.equal(qcRead.data.total, 1);
  const adminRead = api('GET', '/api/tickets?per=15', {}, adminToken);
  assert.equal(adminRead.data.total, 1, 'مدیر هم همان یک رکورد را می‌بیند (داده هنوز یکی است)');

  /* ۷) خروج و خروج اجباری همه‌ی نشست‌ها */
  assert.equal(api('POST', '/api/auth/logout', { token: qcToken }, qcToken).status, 200);
  assert.equal(api('GET', '/api/bootstrap', {}, qcToken).data.auth.user, null);
  const epochBefore = properties.get('QC_GAS_TOKEN_EPOCH');
  assert.equal(context.clearSessions_().ok, true);
  assert.notEqual(properties.get('QC_GAS_TOKEN_EPOCH'), epochBefore, 'شماره‌ی نشست‌ها بالا می‌رود');
  assert.equal(api('GET', '/api/bootstrap', {}, adminToken).data.auth.user, null, 'توکن مدیر هم باطل شد');
  const relogin = api('POST', '/api/auth/login', { name: 'مدیر سیستم', password: 'admin-1234-long' });
  const token2 = relogin.data.token;

  /* ۸) بازه‌های ماه مالی روی تب Fiscal_Months */
  const saved = api('PUT', '/api/fiscal-months', { months: months }, token2);
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const fiscal = sheet('Fiscal_Months');
  assert.deepEqual([...fiscal.head].slice(0, 5), ['id', 'name', 'from', 'to', 'note']);
  assert.deepEqual([...fiscal.rows].map((row) => fiscal.col(row, 'name')), ['دوره قبل', 'دوره جاری']);
  const readFiscal = api('GET', '/api/fiscal-months', {}, token2);
  assert.equal(readFiscal.data.current.name, 'دوره جاری');
  assert.equal(readFiscal.data.previous.name, 'دوره قبل');
  assert.deepEqual([...readFiscal.data.options].map((o) => o.value).slice(0, 2), ['fm:cur', 'fm:prev']);
  assert.equal(api('PUT', '/api/fiscal-months', { months: months }).status, 401, 'بدون نشست نوشته نمی‌شود');

  /* ۹) تب Elements: نوشتن از سامانه و ویرایش مستقیم روی شیت */
  const put = api('PUT', '/api/criteria',
    { form: 'tele', elements: [{ key: 'q1', label: 'سلام و شروع', excelKey: 'Q1', active: true }] }, token2);
  assert.equal(put.status, 200, JSON.stringify(put.data));
  const elements = sheet('Elements');
  assert.deepEqual([...elements.head].slice(0, 9), ['scope', 'team', 'form', 'key', 'label', 'excelKey', 'active', 'aliases', 'order']);
  const q1 = elements.rows.find((row) => elements.col(row, 'key') === 'q1');
  assert.ok(q1, 'ردیف المان روی تب نوشته شد');
  assert.equal(elements.col(q1, 'excelKey'), 'Q1');

  // ویرایش مستقیم روی شیت: نام فارسی و ستون اکسل جدید
  q1[elements.head.indexOf('label')] = 'سلام (ویرایش روی شیت)';
  q1[elements.head.indexOf('excelKey')] = 'Q1_SHEET';
  clock.advance(31000);
  context.crmqcOnSheetChange_();
  const afterEdit = api('GET', '/api/criteria', {}, token2);
  const def = afterEdit.data.config.forms.tele.find((d) => d.key === 'q1');
  assert.equal(def.label, 'سلام (ویرایش روی شیت)');
  assert.equal(def.excelKey, 'Q1_SHEET');
  assert.ok(def.aliases.includes('Q1'), 'ستون اکسل قبلی به aliases منتقل شد');
  const flat = api('GET', '/api/elements', {}, token2);
  assert.ok(flat.data.rows.some((row) => row.key === 'q1' && row.excelKey === 'Q1_SHEET'));

  /* ۱۰) خلاصه‌ی ماهانه روی تب Monthly_Summary */
  const rebuilt = context.rebuildMonthlySummary_();
  assert.equal(rebuilt.ok, true);
  assert.ok(rebuilt.rows >= 1);
  const summary = sheet('Monthly_Summary');
  assert.deepEqual([...summary.head].slice(0, 4), ['month', 'monthLabel', 'fiscal', 'agent']);
  assert.ok(summary.rows.length >= 1);
  assert.ok(summary.rows.some((row) => summary.col(row, 'agent') === target.name));
  /* رکورد نمونه در ماه جاری ثبت شد؛ نام ماه مالی همان بازه‌ی نوشته‌شده روی شیت می‌شود */
  const ticketRow = summary.rows.find((row) => summary.col(row, 'agent') === target.name);
  assert.equal(String(summary.col(ticketRow, 'month')), sampleMonth);
  assert.ok(months.some((m) => String(summary.col(ticketRow, 'fiscal')) === m.name),
    'ستون fiscal از تب Fiscal_Months پر می‌شود: ' + summary.col(ticketRow, 'fiscal'));
  const apiSummary = api('GET', '/api/monthly-summary', {}, token2);
  assert.equal(apiSummary.status, 200);
  assert.ok(apiSummary.data.rows.length >= 1);

  /* یک ستون اختصاصی برای هر کارشناس QC — نه یک ستون با نام‌های ویرگولی */
  assert.ok(!sheet('Agents').head.includes('qcAgents'), 'ستون متنی qcAgents دیگر ساخته نمی‌شود');

  // الف) ذخیره‌ی کاربر QC با تیک‌ها → ستون همان کارشناس QC تیک می‌خورد
  const synced = api('PUT', '/api/qc-users', { id: created.data.user.id, name: 'مبینا', role: 'qc', active: true,
    exts: '', agents: target.name, teams: '', syncColumn: true }, token2);
  assert.equal(synced.status, 200, JSON.stringify(synced.data));
  const written = sheet('Agents');
  assert.ok(written.head.includes('QC: مبینا'), 'ستون «QC: مبینا» ساخته می‌شود: ' + written.head.join('، '));
  const writtenTarget = written.rows.find((row) => written.col(row, 'name') === target.name);
  assert.equal(written.col(writtenTarget, 'QC: مبینا'), '✓', 'تیک همان ردیف روی ستون کارشناس QC می‌نشیند');
  const writtenOther = written.rows.find((row) => written.col(row, 'name') === other.name);
  assert.equal(String(written.col(writtenOther, 'QC: مبینا') || ''), '', 'کارشناس انتخاب‌نشده تیک ندارد');

  // ب) نوشتن مستقیم روی شیت (ستون همان QC) هم دسترسی می‌دهد (دوطرفه)
  writtenOther[written.head.indexOf('QC: مبینا')] = '✓';
  clock.advance(31000);
  context.crmqcOnSheetChange_();
  const qcLogin2 = api('POST', '/api/auth/login', { name: 'مبینا', password: 'qc-1234-longer' });
  assert.equal(qcLogin2.status, 200, JSON.stringify(qcLogin2.data));
  const qcBoot2 = api('GET', '/api/bootstrap', {}, qcLogin2.data.token);
  assert.deepEqual([...qcBoot2.data.agents].map((a) => a.name).sort(), [target.name, other.name].sort(),
    'ستون نوشته‌شده روی شیت به کارشناس QC دسترسی می‌دهد');

  // پ) شیت قدیمی بدون این ستون: با اولین نوشتن، سرستون‌ها درست بازنویسی می‌شود
  const tab = spreadsheet.getSheetByName('Agents');
  const dropped = tab.data[0].indexOf('QC: مبینا');
  tab.data = tab.data.map((row) => row.filter((cell, i) => i !== dropped));
  clock.advance(31000);
  context.crmqcOnSheetChange_();
  const moved = api('PUT', '/api/agents/' + target.id, { subgroup: 'بازبینی' }, token2);
  assert.equal(moved.status, 200, JSON.stringify(moved.data));
  const healed = sheet('Agents');
  assert.ok(healed.head.includes('QC: مبینا'), 'ستون از دست‌رفته دوباره ساخته می‌شود');
  const healedRow = healed.rows.find((row) => healed.col(row, 'id') === target.id);
  assert.ok(healedRow, 'ردیف کارشناس بعد از بازنویسی سر جایش است');
  assert.equal(healed.col(healedRow, 'name'), target.name, 'ستون‌ها جابه‌جا نمی‌شوند');
  assert.equal(healed.col(healedRow, 'ext'), target.ext, 'داخلی هم در ستون خودش می‌ماند');

  /* Direct report URL never exposes settings; admin RPC requires a token. */
  const callPage = context.doGet({ parameter: { page: 'call-report' } });
  assert.ok(callPage.content.includes('data-file="Index"'));
  assert.throws(() => context.getCallReportHtml(''));
  assert.ok(context.getCallReportHtml(token2).includes('data-file="CallReport"'));
  const indexPage = context.doGet({ parameter: {} });
  assert.ok(indexPage.content.includes('data-file="Index"'));
});

/* عملکرد: کش تب‌به‌تب با نسخه‌ی هر تب + خواندن جزئی. ثبت هر ریت و گزارش‌گیری
 * نباید کل شیت را بخواند، و نوشتنِ یک تب هرگز نباید تب‌های دیگر را پاک کند. */
test('standalone Apps Script: کش تب‌به‌تب — ثبت ریت و گزارش بدون خواندن کل شیت', () => {
  const { context, spreadsheet, cache, clock, properties } = createAppsScriptContext();
  context.setupStandaloneApp_();
  useTestAdmin(context);
  const sheet = (name) => spreadsheet.getSheetByName(name);
  const counters = () => { const o = {}; spreadsheet.getSheets().forEach((s) => { o[s.getName()] = s.calls; }); return o; };
  const delta = (a, b) => Object.keys(b).filter((k) => b[k] !== a[k]).map((k) => k + ':' + (b[k] - a[k]));
  const pick = (list, re) => list.filter((item) => re.test(item));

  /* داده‌ی حجیم در تب‌هایی که مسیر ثبت ریت هیچ نیازی به آن‌ها ندارد */
  const callsSheet = sheet('Calls');
  const callHead = callsSheet.data[0];
  for (let i = 0; i < 40; i++) {
    callsSheet.data.push(callHead.map((key) => {
      const row = { syncId: 'c' + i, expertName: 'کارشناس نمونه', team: 'تیم نمونه', score: 90, redline: 0,
        reviewDate: '1405/06/10', callDate: '1405/06/10', formType: 'tele', sourceRow: i + 2, listeningTime: '30', callDuration: '120' };
      return row[key] === undefined ? '' : row[key];
    }));
  }
  clock.advance(31000);
  context.crmqcOnSheetChange_();

  const bootstrap = context.crmqcApi('GET', '/api/bootstrap', {});
  assert.equal(bootstrap.status, 200, bootstrap.data && bootstrap.data.error);
  assert.equal(bootstrap.data.counts.calls, 40);
  const agent = bootstrap.data.agents[0];

  // ۱) GET گرم: هیچ تبی از شیت خوانده نمی‌شود
  let c0 = counters();
  for (let i = 0; i < 3; i++) assert.equal(context.crmqcApi('GET', '/api/bootstrap', {}).status, 200);
  assert.deepEqual(delta(c0, counters()), [], 'GET گرم نباید هیچ تبی را از شیت بخواند');
  assert.ok(cache.hits > 0, 'کش تب‌ها باید خواندن‌ها را سرو کند');

  const rate = (code) => context.crmqcApi('POST', '/api/tickets', {
    qcAgent: bootstrap.data.qcAgents[0], reviewDate: '1405/06/11', ticketDate: '1405/06/11',
    agentName: agent.name, team: agent.team, ticketCode: code,
    q1: '1', q2: '1', q3: '0', q4: '1', redline: '0', comment: 'perf'
  });

  // ۲) ثبت ریت: فقط تب تیکت (و Meta/خلاصه)؛ تماس‌ها و سوشال‌ها اصلاً خوانده نمی‌شوند
  c0 = counters();
  const first = rate('PERF-1');
  assert.equal(first.status, 200, first.data && first.data.error);
  const touched = delta(c0, counters());
  assert.ok(pick(touched, /^Tickets:/).length, 'تب تیکت باید نوشته شود');
  assert.deepEqual(pick(touched, /^(Calls|Socials|Agents|Actions|QC_Users|QC_Agents|Elements|Fiscal_Months|Reminders):/), [],
    'ثبت ریت نباید تب‌های بی‌ربط را بخواند یا بنویسد: ' + touched.join(' '));

  // ۳) نوشتنِ بعدی، تب خلاصه‌ی ماهانه را دوباره نمی‌سازد (throttle)
  c0 = counters();
  assert.equal(rate('PERF-2').status, 200);
  const touched2 = delta(c0, counters());
  assert.deepEqual(pick(touched2, /^Monthly_Summary:/), [], 'بازسازی خلاصه باید محدود به هر بازه‌ی زمانی باشد');
  assert.deepEqual(pick(touched2, /^(Calls|Socials|Agents):/), [], 'خواندن جزئی نباید به تب‌های دیگر دست بزند');

  // ۴) داده‌ی تب‌های دیگر سالم می‌ماند (خواندن جزئی به معنی پاک‌شدن تب نیست)
  assert.equal(sheet('Calls').data.length, 41);
  const status = context.crmqcApi('GET', '/api/data/status', {});
  assert.equal(status.status, 200);
  assert.equal(status.data.calls, 40);
  assert.equal(status.data.tickets, 2);

  // ۵) bootstrap پس از ذخیره (کاری که کلاینت می‌کند) بدون خواندن شیت، شمارش تازه دارد
  c0 = counters();
  const after = context.crmqcApi('GET', '/api/bootstrap', {});
  assert.equal(after.data.counts.tickets, 2);
  assert.equal(after.data.counts.calls, 40);
  assert.deepEqual(delta(c0, counters()), [], 'bootstrap پس از ریت نباید شیت را بخواند (کش write-through)');

  // ۶) پس از پایان بازه‌ی زمانی، نوشتنِ بعدی تب خلاصه را تازه می‌کند
  properties.set('QC_GAS_SUMMARY_AT', String(Date.now() - 10 * 60 * 1000));
  c0 = counters();
  assert.equal(rate('PERF-3').status, 200);
  assert.ok(pick(delta(c0, counters()), /^Monthly_Summary:/).length, 'پس از پایان بازه، خلاصه باید بازسازی شود');
  assert.ok(sheet('Monthly_Summary').data.length > 1, 'تب خلاصه باید سطر داشته باشد');
  const summary = context.crmqcApi('GET', '/api/monthly-summary', {});
  assert.equal(summary.status, 200);
  assert.equal(summary.data.rows.reduce((n, r) => n + (r.tickets || 0), 0), 3);

  // ۷) ویرایش مستقیم روی شیت: کش باطل می‌شود و خواندن بعدی از خود شیت است
  const agentsSheet = sheet('Agents');
  const head = agentsSheet.data[0];
  const manual = Array(head.length).fill('');
  manual[head.indexOf('id')] = 950;
  manual[head.indexOf('name')] = 'Perf Sheet Agent';
  manual[head.indexOf('team')] = 'تیم نمونه';
  manual[head.indexOf('active')] = true;
  agentsSheet.data.push(manual);
  clock.advance(31000);
  context.crmqcOnSheetChange_();
  c0 = counters();
  const agents = context.crmqcApi('GET', '/api/agents', {});
  assert.equal(agents.status, 200);
  assert.ok(agents.data.some((row) => row.name === 'Perf Sheet Agent'), 'ویرایش بیرونی باید دیده شود');
  assert.ok(delta(c0, counters()).length > 0, 'پس از ویرایش بیرونی، خواندن باید از شیت انجام شود');

  // ۸) بازخوانی دستی هم کش را دور می‌زند و داده‌ی کامل را برمی‌گرداند
  const refreshed = context.refreshFromSheet_();
  assert.equal(refreshed.ok, true);
  assert.equal(refreshed.counts.tickets, 3);
  assert.equal(refreshed.counts.calls, 40);
});

/* تور ایمنی خواندن جزئی: اگر مسیری تبی را تغییر دهد که بارگذاری نشده، باید
 * تشخیص داده شود تا درخواست با خواندن کامل تکرار شود (نه نوشتنِ تب خالی). */
test('partial loads detect mutations of tabs they did not read', () => {
  const { context, spreadsheet } = createAppsScriptContext();
  context.setupStandaloneApp_();
  const partial = context.normalizeDatabase_(context.readDatabase_(spreadsheet, ['meta', 'settings', 'lists', 'tickets']));
  const loaded = ['meta', 'settings', 'lists', 'tickets'];
  const beforeJson = context.diffFingerprints_(partial);
  /* آرایه‌های برگشتی از vm را بازسازی می‌کنیم تا مقایسه‌ی ساختاری معتبر باشد */
  const missingOf = (db) => Array.from(context.missingTabs_(beforeJson, db, loaded)).sort();
  assert.deepEqual(missingOf(partial), [], 'بدون تغییر، تبی جا نیفتاده است');

  const mutated = JSON.parse(JSON.stringify(partial));
  mutated.socials = [{ id: 1, agentName: 'کارشناس نمونه', reviewDate: '1405/06/11' }];
  assert.deepEqual(missingOf(mutated), ['socials']);

  mutated.callFeedbacks = [{ syncId: 'x', expertName: 'کارشناس نمونه' }];
  mutated.agentActions = { 'کارشناس نمونه': [{ id: 1, date: '1405/06/11', type: 'بازخورد' }] };
  assert.deepEqual(missingOf(mutated), ['agentActions', 'callFeedbacks', 'socials']);

  /* تغییرِ تبی که بارگذاری شده، «جاافتاده» حساب نمی‌شود */
  const okChange = JSON.parse(JSON.stringify(partial));
  okChange.tickets = [{ id: 1, ticketCode: 'T-1', agentName: 'کارشناس نمونه' }];
  assert.deepEqual(missingOf(okChange), []);
});

/* یک ستون برای هر کارشناس QC روی تب Agents: ساخت، تغییر نام، حذف و بقای ستونِ
 * دستی‌نوشته — این همان چیزی است که کاربر می‌خواهد به‌جای سلول‌های ویرگولی. */
test('standalone Apps Script: ستون اختصاصی هر کارشناس QC ساخته، تغییر نام و حذف می‌شود', () => {
  const { context, spreadsheet, clock } = createAppsScriptContext();
  context.setupStandaloneApp_();
  const token = useTestAdmin(context);
  const api = (method, url, body, token) => context.crmqcApi(method, url, body, token);
  const tab = () => spreadsheet.getSheetByName('Agents');
  const head = () => tab().data[0].map((cell) => String(cell));
  const column = (name) => head().indexOf('QC: ' + name);
  const rowOf = (name) => {
    const nameCol = head().indexOf('name');
    return tab().data.slice(1).find((row) => String(row[nameCol]) === name);
  };
  const target = api('GET', '/api/bootstrap').data.agents[0];
  const other = api('GET', '/api/bootstrap').data.agents[1];

  /* ۱) ساخت کاربر QC → ستون اختصاصی همان نام */
  const created = api('POST', '/api/qc-users', { name: 'مبینا', role: 'qc', active: true, password: 'qc-1234-longer' }, token);
  assert.equal(created.status, 200, JSON.stringify(created.data));
  assert.ok(column('مبینا') > 0, 'ستون «QC: مبینا» ساخته شد: ' + head().join('، '));
  const nameCol = head().indexOf('name');
  assert.equal(String(tab().data[0][nameCol]), 'name', 'ستون‌های پایه جابه‌جا نشدند');
  assert.ok(!head().includes('qcAgents'), 'ستون متنی قدیمی ساخته نمی‌شود');

  /* ۲) تیک زدن روی شیت (دستی) → در اپ همان کارشناس QC دیده می‌شود */
  rowOf(target.name)[column('مبینا')] = '✓';
  clock.advance(31000);
  context.crmqcOnSheetChange_();
  const seen = api('GET', '/api/agents', null, token).data.find((a) => a.name === target.name);
  assert.deepEqual([...seen.qcAgents], ['مبینا'], 'تیک ستون روی شیت به فهرست QC تبدیل شد');

  /* ۳) افزودن کارشناس QC دوم → ستون دوم بدون از دست رفتن تیک‌ها */
  const second = api('POST', '/api/qc-users', { name: 'هادی', role: 'qc', active: true, password: 'qc-5678-longer' }, token);
  assert.equal(second.status, 200, JSON.stringify(second.data));
  assert.ok(column('هادی') > 0, 'ستون دوم ساخته شد');
  assert.equal(rowOf(target.name)[column('مبینا')], '✓', 'تیک قبلی حفظ شد');
  assert.equal(String(rowOf(target.name)[column('هادی')] || ''), '', 'ستون جدید برای این کارشناس خالی است');

  /* ۴) کارشناس QC مسئول را عوض کن (تیک ها را در اپ بزن) */
  const both = api('PUT', '/api/agents/' + target.id, { qcAgents: ['هادی'] }, token);
  assert.equal(both.status, 200, JSON.stringify(both.data));
  assert.equal(String(rowOf(target.name)[column('مبینا')] || ''), '', 'تیک قدیمی برداشته شد');
  assert.equal(rowOf(target.name)[column('هادی')], '✓', 'تیک جدید نوشته شد');

  /* ۵) تغییر نام کاربر QC → سرستون همان ستون عوض می‌شود و تیک‌ها می‌مانند */
  const users = api('GET', '/api/qc-users', null, token).data.users;
  const hadi = users.find((u) => u.name === 'هادی');
  const renamed = api('PUT', '/api/qc-users', { id: hadi.id, name: 'هادی رضایی', role: 'qc', active: true, syncColumn: true }, token);
  assert.equal(renamed.status, 200, JSON.stringify(renamed.data));
  assert.ok(column('هادی رضایی') > 0, 'سرستون به نام تازه تغییر کرد');
  assert.equal(column('هادی'), -1, 'سرستون قدیمی نمانده است');
  assert.equal(rowOf(target.name)[column('هادی رضایی')], '✓', 'تیک بعد از تغییر نام حفظ شد');

  /* ۶) ستون دست‌نوشته‌ی روی شیت (نامی خارج از فهرست) با نوشتن‌های بعدی پاک نمی‌شود */
  const manual = tab();
  manual.data[0].push('QC: سارا');
  manual.data[1].push('✓');
  clock.advance(31000);
  context.crmqcOnSheetChange_();
  api('PUT', '/api/agents/' + other.id, { subgroup: 'واحد ویژه' }, token);
  assert.ok(head().indexOf('QC: سارا') > 0, 'ستون دست‌نوشته حفظ شد');
  const manualRow = rowOf(String(manual.data[1][manual.data[0].indexOf('name')]));
  assert.equal(String(manualRow[head().indexOf('QC: سارا')] || ''), '✓', 'تیک ستون دست‌نوشته حفظ شد');

  /* ۷) حذف حساب کاربر: تیک‌هایش پاک می‌شود ولی خودِ کارشناس QC (و ستونش) می‌ماند،
   * چون فهرست کارشناسان QC از حساب‌ها جداست و ممکن است بخواهید سوابقش بماند. */
  const beforeDelete = api('GET', '/api/qc-users', null, token).data.users;
  const deleted = api('DELETE', '/api/qc-users/' + beforeDelete.find((u) => u.name === 'هادی رضایی').id, null, token);
  assert.equal(deleted.status, 200, JSON.stringify(deleted.data));
  assert.ok(column('هادی رضایی') > 0, 'ستون کارشناس QC می‌ماند');
  assert.equal(String(rowOf(target.name)[column('هادی رضایی')] || ''), '', 'تیک‌های حساب حذف‌شده پاک شدند');
  assert.ok(column('مبینا') > 0, 'ستون بقیه‌ی کارشناسان QC سر جایش است');

  /* ۸) حذف خود کارشناس QC از فهرست → ستونش هم از شیت برداشته می‌شود */
  const dropped = api('DELETE', '/api/qc-agents/' + encodeURIComponent('هادی رضایی'), null, token);
  assert.equal(dropped.status, 200, JSON.stringify(dropped.data));
  assert.equal(column('هادی رضایی'), -1, 'با حذف کارشناس QC، ستونش برداشته می‌شود');
  assert.ok(column('مبینا') > 0, 'بقیه‌ی ستون‌ها دست‌نخورده‌اند');
});

/* رگرسیون باگ گزارش‌شده: در باندل Apps Script صفحه‌ی «پرونده کارشناس» با
 * «Cannot read properties of null (reading 'replaceWith')» می‌افتاد و پاپ‌آپ
 * کارشناس خالی می‌ماند. این تست همان باندل تولیدی (Index.html) را در jsdom
 * بالا می‌آورد و مسیر واقعی «تحلیل ریت تماس → کلیک روی ردیف کارشناس» را
 * با پل google.script.run اجرا می‌کند.
 */
test('Apps Script bundle: پرونده کارشناس و پاپ‌آپ کارشناس با داده بالا می‌آیند', async (t) => {
  const { JSDOM } = require('jsdom');
  const C = require('../shared/calc');
  const { context } = createAppsScriptContext();
  context.setupStandaloneApp();
  const api = (method, url, body, token) => context.crmqcApi(method, url, body || {}, token || '');
  /* ساخت مدیر فقط از داخل شیت (توابع مالک) مجاز است؛ /api/auth/setup از وب مسدود است. */
  const boot = api('GET', '/api/bootstrap').data;
  context.createFirstAdmin_('مدیر تست', 'admin-1234-long');
  const admin = api('POST', '/api/auth/login', { name: 'مدیر تست', password: 'admin-1234-long' });
  assert.equal(admin.status, 200, JSON.stringify(admin.data));
  const token = admin.data.token;
  const agents = api('GET', '/api/bootstrap', {}, token).data.agents;
  const target = agents[0];
  const today = C.formatJalali(C.todayJalali());
  for (const [code, score] of [['NAV-1', 100], ['NAV-2', 80]]) {
    const saved = api('POST', '/api/tickets', {
      qcAgent: api('GET', '/api/bootstrap', {}, token).data.qcAgents[0], reviewDate: today, ticketDate: today, agentName: target.name, team: target.team,
      ticketCode: code, q1: '1', q2: '1', q3: '1', q4: '1', redline: '0', comment: 'nav'
    }, token);
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
  }

  const html = fs.readFileSync(path.join(__dirname, '..', 'apps-script-full', 'Index.html'), 'utf8');
  const dom = new JSDOM(html, { url: 'https://script.google.com/macros/s/test/exec', runScripts: 'dangerously', pretendToBeVisual: true });
  t.after(() => dom.window.close());
  const w = dom.window;
  w.scrollTo = () => {}; w.HTMLElement.prototype.scrollIntoView = () => {};
  w.CSS = { escape: (s) => String(s).replace(/["\\]/g, '\\$&') };
  w.HTMLCanvasElement.prototype.getContext = () => null;
  w.Chart = class { static defaults = { font: {} }; destroy() {} update() {} };
  w.google = { script: { run: (() => {
    function make(ok, fail) {
      return { withSuccessHandler(fn) { return make(fn, fail); }, withFailureHandler(fn) { return make(ok, fn); },
        crmqcApi(method, url, body) {
          const packet = api(method, url, body, token);
          setTimeout(() => (packet.status >= 200 && packet.status < 300 ? ok && ok(packet) : fail && fail(new Error(String(packet.data && packet.data.error)))), 0);
          return this;
        } };
    }
    return make(null, null);
  })() } };
  await new Promise((resolve) => { if (w.document.readyState === 'complete') resolve(); else w.addEventListener('load', resolve, { once: true }); });
  await w.App.boot();
  w.App.startSyncWatch = () => {};
  w.App.applyTheme = () => {};
  w.App.lightweight = () => false;

  /* دو ناوبری پشت‌سرهم: همان چیزی که در مرورگر دو رندر هم‌زمان می‌سازد */
  w.location.hash = '#/portfolio';
  w.location.hash = '#/portfolio';
  await new Promise((r) => setTimeout(r, 900));
  const content = w.document.querySelector('#content');
  assert.equal(content.textContent.includes('خطا در بارگذاری بخش'), false, 'صفحه‌ی پرونده بدون کرش رندر شد');
  assert.ok(content.querySelector('#pAll'), 'فهرست کارشناسان رندر شد');
  assert.equal(content.querySelector('#pTeamSlot'), null, 'اسلات تیم با کنترل چندانتخابی جایگزین شده است');

  const row = content.querySelector(`#pAll tbody tr[data-name="${target.name}"]`);
  assert.ok(row, 'ردیف کارشناس در فهرست است');
  row.click();
  await new Promise((r) => setTimeout(r, 900));
  const body = w.document.querySelector('#pBody');
  assert.ok(body, 'پاپ‌آپ پرونده باز شد');
  assert.ok(body.innerHTML.length > 4000, 'پاپ‌آپ خالی نیست');
  assert.ok(body.textContent.includes(target.name));
  assert.ok(body.textContent.includes('المان‌های ثابت تماس') && body.textContent.includes('وزن پایه ۴۵٪'), 'خلاصه‌ی نمره‌ها در پاپ‌آپ هست');
});

test('anonymous web app fails closed and does not expose sheet or legacy report settings', () => {
  const { context } = createAppsScriptContext();
  context.setupStandaloneApp_();
  const api = (method, path, body, token) => context.crmqcApi(method, path, body || {}, token);
  assert.equal(api('GET', '/api/agents').status, 401);
  assert.equal(api('GET', '/api/tickets').status, 401);
  assert.equal(api('GET', '/api/session-snapshot').status, 403);
  assert.equal(api('POST', '/api/auth/setup', { name: 'attacker', password: 'attacker-long-password' }).status, 403);
  assert.equal(api('POST', '/api/auth/setup/extra', { name: 'attacker', password: 'attacker-long-password' }).status, 404);
  assert.equal(api('POST', '/api/auth/login/extra', { name: 'attacker', password: 'attacker-long-password' }).status, 404);
  assert.deepEqual([...api('GET', '/api/bootstrap').data.agents], []);
  assert.equal(api('GET', '/api/bootstrap').data.counts.tickets, 0);
  assert.deepEqual(Object.keys(api('GET', '/api/bootstrap').data.lists), []);
  assert.throws(() => context.getCallReportHtml(''));
  assert.throws(() => context.getCallReportSettings(''));
  assert.throws(() => context.saveCallReportSetting('bimeh_bazar_experts_v2', '[]', ''));
  assert.ok(context.doGet({ parameter: { page: 'call-report' } }).content.includes('data-file="Index"'));
  assert.throws(() => context.createFirstAdmin_('مدیر', 'short'));
  context.createFirstAdmin_('مدیر', 'strong-password-123');
  assert.throws(() => context.createFirstAdmin_('attacker', 'another-strong-password'));
  const login = api('POST', '/api/auth/login', { name: 'مدیر', password: 'strong-password-123' });
  assert.equal(login.status, 200);
  const admin = login.data.token;
  assert.ok(context.getCallReportHtml(admin).includes('data-file="CallReport"'));
  assert.equal(context.saveCallReportSetting('bimeh_bazar_experts_v2', '[]', admin).ok, true);
  assert.equal(api('GET', '/api/session-snapshot', {}, admin).status, 403);
  assert.equal(api('PUT', '/api/settings', { authMode: 'off' }, admin).status, 403);
  assert.equal(api('POST', '/api/qc-users', { name: 'short', role: 'qc', password: 'short' }, admin).status, 400);
  const qc = api('POST', '/api/qc-users', { name: 'QC', role: 'qc', exts: '*', password: 'strong-qc-password' }, admin);
  assert.equal(qc.status, 200, JSON.stringify(qc.data));
  const qcLogin = api('POST', '/api/auth/login', { name: 'QC', password: 'strong-qc-password' });
  const qcToken = qcLogin.data.token;
  assert.equal(qcLogin.data.user.role, 'qc');
  for (const path of ['/api/qc-users', '/api/settings', '/api/backup', '/api/criteria'])
    assert.equal(api('GET', path, {}, qcToken).status, 403, path);
  assert.equal(api('PUT', '/api/settings', { orgName: 'intrusion' }, qcToken).status, 403);
  assert.throws(() => context.getCallReportHtml(qcToken));
  assert.throws(() => context.saveCallReportSetting('bimeh_bazar_experts_v2', '[]', qcToken));
  const id = qc.data.user.id;
  assert.equal(api('PUT', '/api/qc-users/' + id, { id, name: 'QC', role: 'qc', exts: '*', password: 'new-qc-password-456' }, admin).status, 200);
  assert.equal(api('GET', '/api/tickets', {}, qcToken).status, 401, 'old token must expire when password changes');
  assert.equal(api('POST', '/api/auth/login', { name: 'QC', password: 'new-qc-password-456' }).status, 200);
});

test('anonymous login is throttled and error messages do not enumerate users', () => {
  const { context } = createAppsScriptContext();
  context.setupStandaloneApp_();
  context.createFirstAdmin_('مدیر', 'strong-password-123');
  const login = (name, password) => context.crmqcApi('POST', '/api/auth/login', { name, password });
  assert.equal(login('missing', 'bad').data.error, login('مدیر', 'bad').data.error);
  for (let i = 0; i < 4; i++) assert.equal(login('مدیر', 'bad').status, 401);
  assert.equal(login('مدیر', 'strong-password-123').status, 429);
});

test('generated server has no public administrative RPC functions', () => {
  const { context } = createAppsScriptContext();
  const exposed = Object.keys(context).filter(name => typeof context[name] === 'function' && !name.endsWith('_'));
  assert.deepEqual(exposed.sort(), ['URLSearchParams', 'crmqcApi', 'doGet', 'getCallReportHtml', 'getCallReportSettings', 'onOpen', 'saveCallReportSetting', 'setupStandaloneApp', 'createFirstAdminFromSheet', 'resetAdminFromSheet', 'refreshFromSheet', 'rebuildMonthlySummary', 'clearSessions', 'crmqcOnSheetChange'].sort());
});


test('owner-only menu functions fail in a web-app context', () => {
  const { context, properties } = createAppsScriptContext();
  context.setupStandaloneApp();
  const epoch = properties.get('QC_GAS_TOKEN_EPOCH');
  context.SpreadsheetApp.getActiveSpreadsheet = () => null;
  for (const name of ['setupStandaloneApp', 'createFirstAdminFromSheet', 'resetAdminFromSheet', 'refreshFromSheet', 'rebuildMonthlySummary', 'clearSessions', 'crmqcOnSheetChange'])
    assert.throws(() => context[name](), undefined, name);
  assert.equal(properties.get('QC_GAS_TOKEN_EPOCH'), epoch);
});

test('owner can upgrade an old short admin password without exposing setup to the web', () => {
  const { context, spreadsheet } = createAppsScriptContext();
  context.setupStandaloneApp_();
  context.createFirstAdmin_('مدیر', 'strong-password-123');
  const before = context.crmqcApi('POST', '/api/auth/login', { name: 'مدیر', password: 'strong-password-123' });
  assert.equal(before.status, 200);
  context.resetAdmin_('مدیر', 'new-strong-password-456');
  assert.equal(context.crmqcApi('GET', '/api/tickets', {}, before.data.token).status, 401);
  assert.equal(context.crmqcApi('POST', '/api/auth/login', { name: 'مدیر', password: 'new-strong-password-456' }).status, 200);
  assert.throws(() => context.resetAdmin_('مدیر', 'short'));
  const users = spreadsheet.getSheetByName('QC_Users');
  assert.ok(users.data[1].some(value => String(value).startsWith('sha256$')));
  users.data[1][users.data[0].indexOf('password')] = context.QCAccess.hashPassword('short');
  context.crmqcOnSheetChange_();
  assert.equal(context.crmqcApi('POST', '/api/auth/login', { name: 'مدیر', password: 'short' }).status, 401, 'legacy short password cannot be used');
  context.resetAdmin_('مدیر', 'restored-strong-password-123');
  assert.equal(context.crmqcApi('POST', '/api/auth/login', { name: 'مدیر', password: 'restored-strong-password-123' }).status, 200);
});

test('default generated pages bundle their scripts and set Apps Script mode before route code', () => {
  const { JSDOM } = require('jsdom');
  for (const file of ['Index.html', 'CallReport.html']) {
    const html = fs.readFileSync(path.join(__dirname, '..', 'apps-script-full', file), 'utf8');
    const dom = new JSDOM(html);
    const remote = [...dom.window.document.querySelectorAll('script[src],link[href]')]
      .map(node => node.getAttribute('src') || node.getAttribute('href'))
      .filter(url => /^https?:\/\//i.test(url));
    assert.deepEqual(remote, [], file + ' must not load external executable code or styles');
    assert.ok(!html.includes('__CF$cv$params'), file + ' must not contain legacy challenge scripts');
    dom.window.close();
    if (file === 'Index.html') {
      assert.ok(html.indexOf('window.APP_SCRIPT_MODE = true') < html.indexOf('/* pages/callReport.js */'));
    }
  }
});

test('generated anonymous web app starts in locked Apps Script mode without a Google user', async () => {
  const { JSDOM, VirtualConsole } = require('jsdom');
  const html = fs.readFileSync(path.join(__dirname, '..', 'apps-script-full', 'Index.html'), 'utf8')
    .split('__QC_APP_SCRIPT_URL__').join('https://script.google.com/macros/s/demo/exec');
  const seen = [];
  const dom = new JSDOM(html, {
    url: 'https://example.test/', runScripts: 'dangerously', pretendToBeVisual: true,
    virtualConsole: new VirtualConsole(),
    beforeParse(w) {
      w.scrollTo = () => {};
      const runner = {
        withSuccessHandler(fn) { this.ok = fn; return this; },
        withFailureHandler(fn) { this.fail = fn; return this; },
        crmqcApi(method, url) {
          seen.push([method, url]);
          const ok = this.ok;
          setTimeout(() => ok({ status: 200, data: { required: true, accounts: [], firstRun: false, orgName: '' } }), 0);
        }
      };
      w.google = { script: { run: runner } };
    }
  });
  try {
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(dom.window.APP_SCRIPT_MODE, true);
    assert.equal(dom.window.QCAuth.required, true);
    assert.equal(dom.window.document.querySelector('#authGate').hidden, false);
    assert.ok(seen.some(call => call[1] === '/api/auth/accounts'));
    assert.ok(!seen.some(call => call[1] === '/api/bootstrap'));
  } finally { dom.window.close(); }
});

test('Apps Script: Azar calls, period summary and ticket/social survive sheet reload and produce weighted profile', () => {
  const {context} = createAppsScriptContext();
  context.setupStandaloneApp_(); useTestAdmin(context);
  const agent = context.crmqcApi('GET', '/api/bootstrap', {}).data.agents[0];
  const name = agent.name, from = '1405/09/01', to = '1405/09/30';
  const files = [
    {name:'qc_acc.xlsx', rows:[{account_expert_name:name, form_created_date:'1405/09/05', action_date:'1405/09/04', score:80, lead_phone:'09120000001', cta_and_follow_up:'0', redline:'1', listening_duration:'150'}]},
    {name:'new_acc_score_calc.xlsx', rows:[{account_expert_name:name, calc_situational_score:60, avg_score:80, n_cta_and_follow_up:1}]},
    {name:'ticket.xlsx',kind:'ticket',rows:[{'نام کارشناس':name,'تیم کارشناس':agent.team,'تاریخ بررسی':14050905,'نمره نهایی':40,'کد یکتای تیکت':'123'}]},
    {name:'social.xlsx',kind:'social',rows:[{'نام کارشناس':name,'تیم کارشناس':agent.team,'تاریخ ارزیابی':14050905,'نمره نهایی':20,'وضعیت ارزیابی':'معتبر'}]}
  ];
  const bad = context.crmqcApi('POST','/api/calls/files',{files:[files[1]],mode:'append'});
  assert.equal(bad.data.results[0].ok,false, 'summary without an explicit range must not be used');
  const uploaded = context.crmqcApi('POST','/api/calls/files',{files,mode:'append',summaryRange:{from,to}});
  assert.equal(uploaded.status,200,JSON.stringify(uploaded.data));
  assert.ok(uploaded.data.results.every(r=>r.ok),JSON.stringify(uploaded.data.results));
  context.invalidateTabCache_();
  const prof = context.crmqcApi('GET','/api/portfolio?ident='+encodeURIComponent(name)+'&from='+from+'&to='+to,{});
  assert.equal(prof.status,200,JSON.stringify(prof.data));
  assert.equal(prof.data.finalScore,60);
  assert.equal(prof.data.calls.rows[0].redline,1);
  assert.equal(prof.data.calls.rows[0].listeningTime,'150');
  assert.equal(prof.data.situationalRows[0].leadPhone,'09120000001');
  assert.equal(prof.data.situationalRows[0].reviewDate,'1405/09/05');
  assert.equal(prof.data.situationalRows[0].callDate,'1405/09/04');
  assert.equal(prof.data.situationalRows[0].values[0].value,0);
  const mismatch = context.crmqcApi('GET','/api/portfolio?ident='+encodeURIComponent(name)+'&from=1405/09/02&to='+to,{});
  assert.equal(mismatch.data.finalScore,60);
  assert.equal(mismatch.data.finalComponents.situational,null);
  assert.ok(mismatch.data.situationalIssue.includes('بازه'));
  const reimport = context.crmqcApi('POST','/api/calls/files',{files,mode:'append',summaryRange:{from,to}});
  assert.ok(reimport.data.results.filter(r=>r.type==='ticket'||r.type==='social').every(r=>r.changes.duplicates===1));
});

test('Apps Script receives all six Azar workbooks and persists independent categories', () => {
  const fs = require('node:fs'), XLSX = require('xlsx');
  const dir = path.join(__dirname, '..', '..', 'Azar Data');
  const paths = fs.readdirSync(dir);
  function load(prefix, kind) {
    const name = paths.find(x => x.startsWith(prefix));
    const wb = XLSX.readFile(path.join(dir, name));
    const ws = wb.Sheets[kind ? 'Evaluations' : wb.SheetNames[0]];
    let range = 0;
    if (kind) range = XLSX.utils.sheet_to_json(ws,{header:1,defval:''}).findIndex(r => r.includes('نام کارشناس') && r.includes('نمره نهایی'));
    let rows = XLSX.utils.sheet_to_json(ws,{range});
    if (kind === 'social') rows = rows.filter(r => r['نام کارشناس'] && r['وضعیت ارزیابی'] === 'معتبر');
    if (kind === 'ticket') rows = rows.filter(r => r['نام کارشناس']);
    return {name,kind,rows};
  }
  const files = [load('qc_acc_new'),load('qc_tele_new'),load('new_acc_form'),load('new_tele_form'),load('QC _ Ticket','ticket'),load('QC _ Social','social')];
  const {context} = createAppsScriptContext(); context.setupStandaloneApp_(); useTestAdmin(context);
  const response = context.crmqcApi('POST','/api/calls/files',{files,mode:'append',summaryRange:{from:'1405/08/21',to:'1405/09/20'}});
  assert.equal(response.status,200,JSON.stringify(response.data));
  assert.ok(response.data.results.every(r=>r.ok),JSON.stringify(response.data.results));
  assert.deepEqual(Array.from(response.data.results,r=>r.count),[611,895,24,43,680,987]);
  context.invalidateTabCache_();
  const snapshot = context.crmqcApi('GET','/api/data/status',{});
  assert.equal(snapshot.status,200);
  assert.equal(snapshot.data.undated.calls,0);
  assert.equal(snapshot.data.undated.tickets,1);
  assert.equal(context.crmqcApi('GET','/api/calls',{}).data.count,1506);
  assert.equal(context.crmqcApi('GET','/api/calls',{}).data.meta.situationalFiles.length,2);
  const inventory = context.crmqcApi('GET','/api/data/status',{}).data.sourceFiles;
  assert.ok(inventory.some(f => f.type === 'ticket' && f.name === files[4].name));
  assert.ok(inventory.some(f => f.type === 'social' && f.name === files[5].name));
  assert.ok(inventory.some(f => f.type === 'call' && f.name === files[0].name));
  assert.ok(inventory.some(f => f.type === 'situational' && f.name === files[2].name));
});

test('Apps Script saves a confirmed name alias and fiscal override across sheet reload', () => {
  const {context} = createAppsScriptContext(); context.setupStandaloneApp_(); useTestAdmin(context);
  const agent = context.crmqcApi('POST','/api/agents',{name:'صبا یاری آزمایشی',team:'tele',ext:778899}).data;
  const from='1405/08/19', to='1405/09/19';
  const rows=[{tele_expert_name:'سبا یاری آزمایشی',form_created_date:'1405/09/05',score:80}];
  assert.equal(context.crmqcApi('POST','/api/calls/files',{files:[{name:'qc_tele_test.xlsx',rows}],mode:'append'}).status,200);
  const before=context.crmqcApi('GET','/api/data/status?from='+from+'&to='+to,{}).data;
  assert.ok(Array.from(before.unmatchedNames).some(x=>x.name==='سبا یاری آزمایشی'));
  assert.equal(context.crmqcApi('PUT','/api/agents/'+agent.id,{aliases:['سبا یاری آزمایشی']}).status,200);
  const months=[{id:'auto-1405-09',name:'آذر ۱۴۰۵',from,to}];
  assert.equal(context.crmqcApi('PUT','/api/fiscal-months',{months}).status,200);
  context.invalidateTabCache_();
  const saved=context.crmqcApi('GET','/api/agents',{}).data.find(x=>x.id===agent.id);
  assert.ok(Array.from(saved.aliases).includes('سبا یاری آزمایشی'));
  assert.equal(context.crmqcApi('GET','/api/fiscal-months',{}).data.months[0].from,from);
  const after=context.crmqcApi('GET','/api/data/status?from='+from+'&to='+to,{}).data;
  assert.ok(!Array.from(after.unmatchedNames).some(x=>x.name==='سبا یاری آزمایشی'));
  const prof=context.crmqcApi('GET','/api/portfolio?ident='+encodeURIComponent(agent.name)+'&from='+from+'&to='+to,{}).data;
  assert.equal(prof.calls.count,1); assert.equal(prof.calls.avgScore,80);
  const other=context.crmqcApi('POST','/api/agents',{name:'نام مستقل آزمایشی',team:'tele',ext:778898}).data;
  assert.equal(context.crmqcApi('PUT','/api/agents/'+agent.id,{aliases:[other.name]}).status,400);
});

test('read model requires authentication, scopes records, and excludes credentials', () => {
  const {context} = createAppsScriptContext(); context.setupStandaloneApp_();
  const admin=useTestAdmin(context), api=(method,path,body,token)=>context.crmqcApi(method,path,body||{},token);
  const agents=api('GET','/api/agents',null,admin).data;
  const first=agents.find(a=>a.ext), second=agents.find(a=>a.ext && a.ext!==first.ext);
  assert.equal(api('POST','/api/qc-users',{name:'محدود آزمایشی',role:'qc',active:true,exts:[first.ext],password:'strong-password-test'},admin).status,200);
  const login=api('POST','/api/auth/login',{name:'محدود آزمایشی',password:'strong-password-test'});
  assert.equal(login.status,200);
  assert.equal(api('GET','/api/read-model',null,null).status,401);
  const r=api('GET','/api/read-model',null,login.data.token);
  assert.equal(r.status,200); assert.ok(r.data.agents.some(a=>a.name===first.name));
  assert.ok(!r.data.agents.some(a=>a.name===second.name));
  assert.ok(r.data.tickets.every(x=>x.agentName===first.name));
  assert.equal(r.data.qcUsers,undefined); assert.equal(r.data.callRaw,undefined);
  assert.equal(r.data.settings.authMode,undefined);
});

test('Apps Script manifest grants openById and trigger installation scopes', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'apps-script-full', 'appsscript.json'), 'utf8'));
  assert.ok(manifest.oauthScopes.includes('https://www.googleapis.com/auth/spreadsheets'));
  assert.ok(manifest.oauthScopes.includes('https://www.googleapis.com/auth/script.scriptapp'));
  assert.ok(manifest.oauthScopes.includes('https://www.googleapis.com/auth/script.container.ui'));
  assert.ok(!manifest.oauthScopes.includes('https://www.googleapis.com/auth/spreadsheets.currentonly'));
  assert.equal(manifest.webapp.executeAs, 'USER_DEPLOYING');
});

test('Apps Script stores each undated summary in its explicitly selected fiscal period', () => {
  const {context}=createAppsScriptContext(); context.setupStandaloneApp_(); useTestAdmin(context);
  const name=context.crmqcApi('GET','/api/bootstrap',{}).data.agents[0].name;
  const mk=(nameFile,score,from,to)=>({name:nameFile,summaryRange:{from,to},rows:[{account_expert_name:name,calc_situational_score:score}]});
  const files=[mk('first.xlsx',60,'1405/08/19','1405/09/19'),mk('second.xlsx',80,'1405/09/19','1405/10/19')];
  const result=context.crmqcApi('POST','/api/calls/files',{files,mode:'append',summaryRange:{from:'1405/01/01',to:'1405/01/31'}});
  assert.ok(result.data.results.every(r=>r.ok),JSON.stringify(result.data));
  context.invalidateTabCache_();
  const state=context.crmqcApi('GET','/api/read-model',{}).data;
  const saved=state.callImport.situationalFiles;
  assert.ok(saved.some(f=>f.from==='1405/08/19' && f.to==='1405/09/19' && f.entries[0].score===60));
  assert.ok(saved.some(f=>f.from==='1405/09/19' && f.to==='1405/10/19' && f.entries[0].score===80));
});


test('Jalali dates survive sheet auto-date coercion on initial write, append and update', () => {
  const {context,spreadsheet}=createAppsScriptContext(); context.setupStandaloneApp_(); useTestAdmin(context);
  const sheet=spreadsheet.getSheetByName('Calls'); sheet.simulateDateCoercion=true;
  const name=context.crmqcApi('GET','/api/bootstrap',{}).data.agents[0].name;
  const row=(score,date,phone)=>({tele_expert_name:name,form_created_date:date,action_date:date,score,lead_phone:phone});
  const upload=(filename,rows,mode)=>context.crmqcApi('POST','/api/calls/files',{files:[{name:filename,rows}],mode});
  assert.ok(upload('qc_tele_a.xlsx',[row(100,'1405/09/15','09111111111')],'append').data.results[0].ok);
  assert.ok(upload('qc_tele_b.xlsx',[row(90,'1405/08/21','09222222222')],'append').data.results[0].ok);
  assert.ok(upload('qc_tele_b.xlsx',[row(80,'1405/08/23','09222222222')],'replace').data.results[0].ok);
  const headers=sheet.data[0], review=headers.indexOf('reviewDate'), call=headers.indexOf('callDate');
  for(const line of sheet.data.slice(1)) { assert.equal(typeof line[review],'string'); assert.equal(typeof line[call],'string'); }
  context.invalidateTabCache_();
  const rows=context.crmqcApi('GET','/api/read-model',{}).data.callFeedbacks;
  assert.ok(rows.some(r=>r.reviewDate==='1405/09/15'));
  assert.ok(rows.some(r=>r.reviewDate==='1405/08/23'));
});

test('Azar Rahimi calls retain all 20 correct dates after sheet persistence', () => {
  const XLSX=require('xlsx');
  const dir=path.join(__dirname,'..','..','Azar Data');
  const file=fs.readdirSync(dir).find(f=>f.startsWith('qc_tele_new'));
  const book=XLSX.readFile(path.join(dir,file));
  const rows=XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]]).filter(r=>String(r.tele_expert_name||'').trim()==='الهه رحیمی');
  const {context,spreadsheet}=createAppsScriptContext(); context.setupStandaloneApp_(); useTestAdmin(context);
  spreadsheet.getSheetByName('Calls').simulateDateCoercion=true;
  const result=context.crmqcApi('POST','/api/calls/files',{files:[{name:file,rows}],mode:'append'});
  assert.equal(result.data.results[0].count,20);
  context.invalidateTabCache_();
  const data=context.crmqcApi('GET','/api/read-model',{}).data;
  const matched=data.callFeedbacks.filter(r=>r.expertName==='الهه رحیمی' && context.window.QCReports.inRange(r.reviewDate,'1405/08/19','1405/09/19'));
  assert.equal(matched.length,20);
  assert.equal(matched.reduce((sum,r)=>sum+r.score,0)/matched.length,85.3);
  assert.ok(matched.some(r=>r.reviewDate==='1405/09/15'));
  assert.ok(matched.some(r=>r.reviewDate==='1405/08/21'));
});

test('Azar Shida call evaluations survive Apps Script upload and appear in fiscal profiles', () => {
  const XLSX=require('xlsx');
  const dir=path.join(__dirname,'..','..','Azar Data');
  const file=fs.readdirSync(dir).find(f=>f.startsWith('qc_tele_new'));
  const book=XLSX.readFile(path.join(dir,file));
  const rows=XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]]);
  const {context,spreadsheet}=createAppsScriptContext(); context.setupStandaloneApp_(); useTestAdmin(context);
  spreadsheet.getSheetByName('Calls').simulateDateCoercion=true;
  const result=context.crmqcApi('POST','/api/calls/files',{files:[{name:file,rows}],mode:'append'});
  assert.equal(result.data.results[0].count,895);
  context.invalidateTabCache_();
  const data=context.crmqcApi('GET','/api/read-model',{}).data;
  const filtered=data.callFeedbacks.filter(r=>r.qcAgent.includes('شیدا') && context.window.QCReports.inRange(r.reviewDate,'1405/08/19','1405/09/19'));
  assert.equal(filtered.length,85);
  const profile=context.crmqcApi('GET','/api/portfolio?ident='+encodeURIComponent('الهه رحیمی')+'&from=1405/08/19&to=1405/09/19',{});
  assert.equal(profile.status,200,JSON.stringify(profile.data));
  assert.equal(profile.data.calls.rows.length,20);
  const shida=Array.from(profile.data.calls.rows).filter(r=>r.qcAgent.includes('شیدا'));
  assert.deepEqual(shida.map(r=>r.score).sort((a,b)=>a-b),[90,90,100,100]);
});

test('Azar Javaher tickets include all seven fiscal evaluations after sheet reload and replacement', () => {
  const XLSX=require('xlsx');
  const dir=path.join(__dirname,'..','..','Azar Data');
  const file=fs.readdirSync(dir).find(f=>f.startsWith('QC _ Ticket'));
  const book=XLSX.readFile(path.join(dir,file)), sheet=book.Sheets.Evaluations;
  const grid=XLSX.utils.sheet_to_json(sheet,{header:1,defval:''});
  const range=grid.findIndex(row=>row.includes('نام کارشناس') && row.includes('نمره نهایی'));
  const rows=XLSX.utils.sheet_to_json(sheet,{range}).filter(r=>r['نام کارشناس']==='جواهر باکودزفولی');
  const {context,spreadsheet}=createAppsScriptContext(); context.setupStandaloneApp_(); useTestAdmin(context);
  spreadsheet.getSheetByName('Tickets').simulateDateCoercion=true;
  const upload=mode=>context.crmqcApi('POST','/api/calls/files',{files:[{name:file,kind:'ticket',rows}],mode});
  assert.equal(upload('append').data.results[0].count,11);
  context.invalidateTabCache_();
  assert.equal(upload('replace').data.results[0].count,11);
  context.invalidateTabCache_();
  const data=context.crmqcApi('GET','/api/read-model',{}).data;
  const matched=data.tickets.filter(r=>r.agentName==='جواهر باکودزفولی' && context.window.QCReports.inRange(r.reviewDate,'1405/08/19','1405/09/19'));
  assert.equal(matched.length,7);
  assert.equal(matched.reduce((sum,r)=>sum+r.score,0)/matched.length,60);
  assert.equal(matched.filter(r=>r.score===0).length,2);
  const profile=context.crmqcApi('GET','/api/portfolio?ident='+encodeURIComponent('جواهر باکودزفولی')+'&from=1405/08/19&to=1405/09/19',{});
  assert.equal(profile.status,200,JSON.stringify(profile.data));
  assert.equal(profile.data.tickets.count,7);
  assert.equal(profile.data.finalComponents.ticket,60);
});

test('Azar Mohadeseh tickets include the boundary and zero score after import', () => {
  const XLSX=require('xlsx');
  const dir=path.join(__dirname,'..','..','Azar Data');
  const file=fs.readdirSync(dir).find(f=>f.startsWith('QC _ Ticket'));
  const book=XLSX.readFile(path.join(dir,file)), sheet=book.Sheets.Evaluations;
  const grid=XLSX.utils.sheet_to_json(sheet,{header:1,defval:''});
  const range=grid.findIndex(row=>row.includes('نام کارشناس') && row.includes('نمره نهایی'));
  const rows=XLSX.utils.sheet_to_json(sheet,{range}).filter(r=>r['نام کارشناس']==='محدثه کریمی');
  const {context,spreadsheet}=createAppsScriptContext(); context.setupStandaloneApp_(); useTestAdmin(context);
  spreadsheet.getSheetByName('Tickets').simulateDateCoercion=true;
  const upload=context.crmqcApi('POST','/api/calls/files',{files:[{name:file,kind:'ticket',rows}],mode:'append'});
  assert.equal(upload.data.results[0].count,7);
  context.invalidateTabCache_();
  const prof=context.crmqcApi('GET','/api/portfolio?ident='+encodeURIComponent('محدثه کریمی')+'&from=1405/08/19&to=1405/09/19',{});
  assert.equal(prof.status,200,JSON.stringify(prof.data));
  assert.equal(prof.data.tickets.count,4);
  assert.equal(prof.data.finalComponents.ticket,53.33);
  assert.ok(prof.data.tickets.rows.some(r=>r.reviewDate==='1405/08/19' && r.score===100));
  assert.ok(prof.data.tickets.rows.some(r=>r.reviewDate==='1405/09/01' && r.score===0));
});

test('Ticket date audit repairs old shifted dates only after approved preview, preserving other data', () => {
  const XLSX=require('xlsx'), dir=path.join(__dirname,'..','..','Azar Data');
  const file=fs.readdirSync(dir).find(f=>f.startsWith('QC _ Ticket'));
  const book=XLSX.readFile(path.join(dir,file)), sheet=book.Sheets.Evaluations;
  const grid=XLSX.utils.sheet_to_json(sheet,{header:1,defval:''});
  const range=grid.findIndex(row=>row.includes('نام کارشناس') && row.includes('نمره نهایی'));
  const rows=XLSX.utils.sheet_to_json(sheet,{range}).filter(r=>r['نام کارشناس']==='محدثه کریمی');
  const files=[{name:file,kind:'ticket',rows}];
  const {context,spreadsheet}=createAppsScriptContext(); context.setupStandaloneApp_(); useTestAdmin(context);
  assert.equal(context.crmqcApi('POST','/api/calls/files',{files,mode:'append'}).status,200);
  const physical=spreadsheet.getSheetByName('Tickets'), headers=physical.data[0];
  const ix=name=>headers.indexOf(name), find=code=>physical.data.find(row=>String(row[ix('ticketCode')])===code);
  find('9967480')[ix('reviewDate')]='1405/08/10';
  find('10174932')[ix('reviewDate')]='1405/08/14';
  context.invalidateTabCache_();
  const audit=context.crmqcApi('POST','/api/calls/files',{files,mode:'audit-ticket-dates'});
  assert.equal(audit.status,200,JSON.stringify(audit.data)); assert.equal(audit.data.changes.length,2);
  assert.equal(find('10174932')[ix('reviewDate')],'1405/08/14');
  const applied=context.crmqcApi('POST','/api/calls/files',{files,mode:'repair-ticket-dates',expected:audit.data.changes});
  assert.equal(applied.status,200,JSON.stringify(applied.data));assert.equal(applied.data.changed,2);
  context.invalidateTabCache_();
  const prof=context.crmqcApi('GET','/api/portfolio?ident='+encodeURIComponent('محدثه کریمی')+'&from=1405/08/19&to=1405/09/19',{}).data;
  assert.equal(prof.tickets.count,4); assert.equal(prof.finalComponents.ticket,53.33);
  assert.equal(find('10174932')[ix('score')],80);
  const rerun=context.crmqcApi('POST','/api/calls/files',{files,mode:'repair-ticket-dates',expected:audit.data.changes});
  assert.equal(rerun.data.changed,0);
});

test('Social audit previews and repairs Maedeh review dates without changing scores', () => {
  const XLSX=require('xlsx'),dir=path.join(__dirname,'..','..','Azar Data');
  const file=fs.readdirSync(dir).find(f=>f.startsWith('QC _ Social'));
  const book=XLSX.readFile(path.join(dir,file));
  const rows=XLSX.utils.sheet_to_json(book.Sheets.Evaluations).filter(r=>r['نام کارشناس']==='مائده سرمدی' && r['وضعیت ارزیابی']==='معتبر');
  const files=[{name:file,kind:'social',rows}];
  const {context,spreadsheet}=createAppsScriptContext(); context.setupStandaloneApp_(); useTestAdmin(context);
  assert.equal(context.crmqcApi('POST','/api/calls/files',{files,mode:'append'}).status,200);
  const sheet=spreadsheet.getSheetByName('Socials'), headers=sheet.data[0];
  const idx=k=>headers.indexOf(k), review=idx('reviewDate');
  for(const row of sheet.data.slice(1)) if(row[review]==='1405/08/27') row[review]='1405/08/18';
  context.invalidateTabCache_();
  const query='/api/portfolio?ident='+encodeURIComponent('مائده سرمدی')+'&from=1405/08/19&to=1405/09/19';
  const before=context.crmqcApi('GET',query,{}).data;
  assert.equal(before.socials.count,7); assert.equal(before.finalComponents.social,96.43);
  const audit=context.crmqcApi('POST','/api/calls/files',{files,mode:'audit-social-dates'});
  assert.equal(audit.status,200,JSON.stringify(audit.data)); assert.equal(audit.data.changes.length,6);
  const done=context.crmqcApi('POST','/api/calls/files',{files,mode:'repair-social-dates',expected:audit.data.changes});
  assert.equal(done.status,200,JSON.stringify(done.data));assert.equal(done.data.changed,6);
  context.invalidateTabCache_();
  const after=context.crmqcApi('GET',query,{}).data;
  assert.equal(after.socials.count,13); assert.equal(after.finalComponents.social,98.08);
});

test('Azar Hasnavand tickets: repair shifted dates and distinguish the fiscal boundary', () => {
  const XLSX=require('xlsx'),dir=path.join(__dirname,'..','..','Azar Data');
  const file=fs.readdirSync(dir).find(f=>f.startsWith('QC _ Ticket'));
  const book=XLSX.readFile(path.join(dir,file)), sheet=book.Sheets.Evaluations;
  const grid=XLSX.utils.sheet_to_json(sheet,{header:1,defval:''});
  const range=grid.findIndex(row=>row.includes('نام کارشناس')&&row.includes('نمره نهایی'));
  const rows=XLSX.utils.sheet_to_json(sheet,{range}).filter(r=>r['نام کارشناس']==='فاطمه حسنوند');
  const files=[{name:file,kind:'ticket',rows}], {context,spreadsheet}=createAppsScriptContext();
  context.setupStandaloneApp_(); useTestAdmin(context);
  assert.equal(context.crmqcApi('POST','/api/calls/files',{files,mode:'append'}).data.results[0].count,12);
  const physical=spreadsheet.getSheetByName('Tickets'),keys=physical.data[0],date=keys.indexOf('reviewDate');
  physical.data.slice(1).forEach(row=>{if(row[date]==='1405/08/19') row[date]='1405/08/10';else if(row[date]==='1405/08/23') row[date]='1405/08/14';});
  context.invalidateTabCache_();
  const profile=from=>context.crmqcApi('GET','/api/portfolio?ident='+encodeURIComponent('فاطمه حسنوند')+'&from='+from+'&to=1405/09/19',{}).data;
  assert.equal(profile('1405/08/19').tickets.count,7);
  const preview=context.crmqcApi('POST','/api/calls/files',{files,mode:'audit-ticket-dates'}).data;
  assert.equal(preview.changes.length,5);
  assert.equal(context.crmqcApi('POST','/api/calls/files',{files,mode:'repair-ticket-dates',expected:preview.changes}).data.changed,5);
  context.invalidateTabCache_();
  assert.equal(profile('1405/08/19').tickets.count,12);
  assert.equal(profile('1405/08/20').tickets.count,8);
});

test('Existing 19-to-19 summary can be explicitly reassigned to corrected fiscal month without reupload', () => {
  const {context}=createAppsScriptContext(); context.setupStandaloneApp_(); useTestAdmin(context);
  const a=context.crmqcApi('GET','/api/bootstrap',{}).data.agents[0], name=a.name;
  const old={from:'1405/08/19',to:'1405/09/19'}, target={from:'1405/08/20',to:'1405/09/19'};
  const files=[{name:'qc_acc.xlsx',rows:[{account_expert_name:name,form_created_date:'1405/09/05',score:80}]},
    {name:'new_acc_score_calc.xlsx',summaryRange:old,rows:[{account_expert_name:name,calc_situational_score:60}]}];
  assert.ok(context.crmqcApi('POST','/api/calls/files',{files,mode:'append'}).data.results.every(r=>r.ok));
  context.invalidateTabCache_();
  const query='/api/portfolio?ident='+encodeURIComponent(name)+'&from='+target.from+'&to='+target.to;
  const before=context.crmqcApi('GET',query,{}).data;
  assert.equal(before.finalComponents.call,80);assert.equal(before.finalComponents.situational,null);
  assert.match(before.situationalIssue,/1405\/08\/19/);
  const source={name:'new_acc_score_calc.xlsx',team:'account',...old};
  const done=context.crmqcApi('POST','/api/calls/files',{mode:'reassign-situational',source,target});
  assert.equal(done.status,200,JSON.stringify(done.data));
  context.invalidateTabCache_();
  const after=context.crmqcApi('GET',query,{}).data;
  assert.equal(after.finalComponents.situational,60);assert.equal(after.finalComponents.call,80);
  assert.equal(after.calls.count,1);
  const stale=context.crmqcApi('POST','/api/calls/files',{mode:'reassign-situational',source,target});
  assert.notEqual(stale.status,200);
});
