'use strict';
// 假的 Google 服务：SpreadsheetApp（分页、按格读写、保护）、DriveApp（文件夹、文件）、
// Utilities、LockService、CacheService、ScriptApp。只用合成资料，不连 Google。
// 用法：const g = fakeGoogle({ me: 'teacher01@school.test' }); const { get } = load(g.stubs);

const { fakeProps, fakeSession } = require('./load');

const DEPLOYER = 'system@school.test';
const TZ_OFFSET = 8 * 3600e3;   // Asia/Kuala_Lumpur

/* ---------- 试算表 ---------- */

class FakeRange {
  constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr: nr || 1, nc: nc || 1 }); }
  getValues() {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = [];
      for (let j = 0; j < this.nc; j++) {
        const v = (this.sh.data[this.r - 1 + i] || [])[this.c - 1 + j];
        row.push(v === undefined ? '' : v);
      }
      out.push(row);
    }
    return out;
  }
  setValues(v) {
    this.sh.guard();
    v.forEach((row, i) => row.forEach((x, j) => this.sh.put(this.r + i, this.c + j, x)));
    return this;
  }
  setValue(x) { this.sh.guard(); this.sh.put(this.r, this.c, x); return this; }
  setFontWeight() { return this; }
}

class FakeSheet {
  constructor(g, name) { this.g = g; this.name = name; this.data = []; this.prot = null; }
  getName() { return this.name; }
  /** 受保护的分页：只有保护名单上的人（部署者）可以写 */
  guard() {
    if (!this.prot) return;
    const who = this.g.effective();
    if (this.prot.editors.indexOf(who) < 0 && this.prot.editors.length) throw new Error('分页「' + this.name + '」受保护，' + who + ' 不能直接改');
  }
  /** 真的 Sheet 会把开头的 ' 当成「纯文字」标记，不存进格子 */
  put(r, c, x) {
    while (this.data.length < r) this.data.push([]);
    const row = this.data[r - 1];
    while (row.length < c) row.push('');
    row[c - 1] = typeof x === 'string' && x.startsWith("'") ? x.slice(1) : x;
  }
  getRange(r, c, nr, nc) { return new FakeRange(this, r, c, nr, nc); }
  getDataRange() { return new FakeRange(this, 1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); }
  getLastRow() {
    for (let i = this.data.length; i > 0; i--) if (this.data[i - 1].some((v) => v !== '' && v != null)) return i;
    return 0;
  }
  getLastColumn() { return Math.max(0, ...this.data.map((r) => r.length)); }
  appendRow(row) { this.guard(); this.data.splice(this.getLastRow(), 0, row.slice()); }
  deleteRow(r) { this.guard(); this.data.splice(r - 1, 1); }
  setFrozenRows() {}
  getProtections() { return this.prot ? [this.prot] : []; }
  protect() {
    const sh = this;
    const p = {
      editors: [DEPLOYER, 'editor@school.test'],   // 新的保护：原本能编辑 Sheet 的人都在里面
      description: '',
      domainEdit: true,
      setDescription(d) { p.description = d; return p; },
      getDescription() { return p.description; },
      getEditors() { return p.editors.map((e) => ({ getEmail: () => e })); },
      removeEditors(list) { const rm = list.map((u) => (typeof u === 'string' ? u : u.getEmail())); p.editors = p.editors.filter((e) => rm.indexOf(e) < 0); return p; },
      canDomainEdit() { return p.domainEdit; },
      setDomainEdit(b) { p.domainEdit = b; return p; },
      remove() { sh.prot = null; }
    };
    sh.prot = p;
    return p;
  }
  /** 测试用：第 2 行起的资料，按标题变成对象 */
  objects() {
    const head = (this.data[0] || []).map(String);
    return this.data.slice(1).filter((r) => r.some((v) => v !== '')).map((r) => {
      const o = {};
      head.forEach((h, i) => { o[h] = r[i] === undefined ? '' : r[i]; });
      return o;
    });
  }
}

class FakeSpreadsheet {
  constructor(g) { this.g = g; this.sheets = []; }
  getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; }
  insertSheet(n) { const s = new FakeSheet(this.g, n); this.sheets.push(s); return s; }
  getSheets() { return this.sheets.slice(); }
  getName() { return '测试数据库'; }
  getId() { return 'SHEET_TEST'; }
  getOwner() { return this.g.owner ? { getEmail: () => this.g.owner } : null; }
  getUrl() { return 'https://docs.google.com/spreadsheets/d/SHEET_TEST/edit'; }
  setSpreadsheetTimeZone() {}
}

/* ---------- Drive ---------- */

let driveSeq = 0;
class FakeIter {
  constructor(list) { this.list = list.slice(); this.i = 0; }
  hasNext() { return this.i < this.list.length; }
  next() { return this.list[this.i++]; }
}

class FakeFile {
  constructor(drive, parent, blob) {
    this.drive = drive; this.id = 'file' + (++driveSeq); this.parent = parent;
    this.name = blob.getName(); this.bytes = blob.getBytes(); this.desc = ''; this.trashed = false;
    drive.files[this.id] = this;
  }
  getId() { return this.id; }
  getName() { return this.name; }
  setName(n) { this.name = n; return this; }
  getDescription() { return this.desc; }
  setDescription(d) { this.desc = d; return this; }
  getParents() { return new FakeIter([this.parent]); }
  moveTo(f) { if (this.drive.failMove && this.drive.failMove(this)) throw new Error('Drive 暂时出错'); this.parent = f; return this; }
  isTrashed() { return this.trashed; }
  setTrashed(b) { this.trashed = b; return this; }
  getSize() { return this.bytes.length; }
  getBlob() { const b = this.bytes; return { getContentType: () => 'image/jpeg', getBytes: () => b }; }
}

class FakeFolder {
  constructor(drive, name, parent) {
    this.drive = drive; this.id = 'folder' + (++driveSeq); this.name = name; this.parent = parent; this.trashed = false;
    drive.folders[this.id] = this;
  }
  getId() { return this.id; }
  getName() { return this.name; }
  getUrl() { return 'https://drive.google.com/drive/folders/' + this.id; }
  isTrashed() { return this.trashed; }
  getFoldersByName(n) { return new FakeIter(Object.values(this.drive.folders).filter((f) => f.parent === this && f.name === n)); }
  createFolder(n) { return new FakeFolder(this.drive, n, this); }
  createFile(blob) { return new FakeFile(this.drive, this, blob); }
  getFiles() { return new FakeIter(Object.values(this.drive.files).filter((f) => f.parent === this && !f.trashed)); }
  /** 测试用：按路径找子文件夹，例 path('2026/班级/测试一甲') */
  path(p) { return p.split('/').reduce((f, n) => f && Object.values(this.drive.folders).find((x) => x.parent === f && x.name === n), this); }
}

function fakeDrive() {
  const d = { files: {}, folders: {}, failMove: null };
  d.root = new FakeFolder(d, '投诉照片（测试）', null);
  d.app = {
    getFolderById(id) { const f = d.folders[id]; if (!f) throw new Error('找不到文件夹 ' + id); return f; },
    getFileById(id) { const f = d.files[id]; if (!f) throw new Error('找不到文件 ' + id); return f; }
  };
  return d;
}

/* ---------- 其它服务 ---------- */

function pad(n, w) { return String(n).padStart(w || 2, '0'); }

/** 只支持本项目用到的格式（yyyy、MM、dd、HH、mm、ss），时区固定 +8 */
function formatDate(date, tz, fmt) {
  const d = new Date(date.getTime() + TZ_OFFSET);
  return fmt.replace('yyyy', d.getUTCFullYear()).replace('MM', pad(d.getUTCMonth() + 1)).replace('dd', pad(d.getUTCDate()))
    .replace('HH', pad(d.getUTCHours())).replace('mm', pad(d.getUTCMinutes())).replace('ss', pad(d.getUTCSeconds()));
}

function fakeCache() {
  const m = new Map();
  return { get: (k) => (m.has(k) ? m.get(k) : null), put: (k, v) => { m.set(k, v); }, remove: (k) => { m.delete(k); }, _map: m };
}

/**
 * 整套假服务。opts.me = 现在用网页的人；opts.props = Script Properties 初始值。
 * 回传 { stubs, ss, drive, props, cache, setMe(email) }。
 */
function fakeGoogle(opts) {
  opts = opts || {};
  let me = opts.me || '';
  const g = { me: () => me, effective: () => out.effective || DEPLOYER, owner: DEPLOYER };
  const ss = new FakeSpreadsheet(g);
  const drive = fakeDrive();
  const props = fakeProps(Object.assign({
    SPREADSHEET_ID: 'SHEET_TEST', ROOT_FOLDER_ID: drive.root.id, BOOTSTRAP_ADMIN: 'boss@school.test'
  }, opts.props || {}));
  const cache = fakeCache();
  const triggers = [];
  // centralSet = 应用中心「设定」；centralYears = 「年份」（没有 = 还没有这个分页）；auth = 授权状态
  const out = { central: null, centralReads: 0, centralSet: [['项目', '值'], ['共用格式版本', 1]], centralYears: null, auth: 'NOT_REQUIRED', perms: [],
    bound: !!opts.bound, effective: '', alerts: [], menu: null };   // bound = 程序绑在试算表；effective = 按选单时执行的人
  // 假的学校通讯录：{ 邮箱: Google 上显示的名字 }；dir.fail = true 模拟查询出错；dir.calls 记查了几次
  const dir = { people: Object.assign({}, opts.directory || {}), fail: false, calls: 0, listCalls: 0 };
  const stubs = {
    Session: {
      getActiveUser: () => ({ getEmail: () => me }),
      getEffectiveUser: () => ({ getEmail: () => g.effective() }),
      getScriptTimeZone: () => 'Asia/Kuala_Lumpur'
    },
    PropertiesService: props,
    // 假的「联课处应用中心」（统一权限）：out.central = 「权限」整页的值；没有 = 打不开。ID 以 CENTRAL 开头的才是它
    SpreadsheetApp: {
      getActiveSpreadsheet: () => (out.bound ? ss : null),
      getUi: () => {
        if (!out.bound) throw new Error('Cannot call SpreadsheetApp.getUi() from this context.');
        const m = { addItem: (t, fn) => { out.menu.items.push([t, fn]); return m; }, addToUi() {} };
        return { alert: (s) => out.alerts.push(s), createMenu: (name) => { out.menu = { name, items: [] }; return m; } };
      },
      openById: (id) => {
        // 应用中心的学生资料试算表：out.students = 「学生」整页的值；readCols 记读了哪几栏
        if (/^STUDENT/.test(id)) {
          if (!out.students) throw new Error('没有权限打开学生资料');
          const st = new FakeSheet(g, '学生');
          st.data = out.students;
          const range = st.getRange.bind(st);
          st.getRange = (r, c, nr, nc) => { if (r > 1) (out.readCols = out.readCols || []).push(String(out.students[0][c - 1]) + (nc > 1 ? '+' : '')); return range(r, c, nr, nc); };
          return { getSheetByName: (n) => (n === '学生' ? st : null) };
        }
        if (!/^CENTRAL/.test(id)) return ss;
        if (!out.central) throw new Error('没有权限打开');
        const tab = (count, values) => ({ getDataRange: () => ({ getValues: () => { out[count] = (out[count] || 0) + 1; return values; } }) });
        return {
          getSheetByName: (n) => {
            if (n === '权限') return tab('centralReads', out.central);
            if (n === '学会' && out.centralClubs) return tab('clubReads', out.centralClubs);
            if (n === '年份' && out.centralYears) return tab('yearReads', out.centralYears);
            if (n === '设定' && out.centralSet) return tab('setReads', out.centralSet);
            return null;
          }
        };
      },
      flush() {}, ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' }
    },
    DriveApp: drive.app,
    Drive: {
      Files: { get: (id) => ({ id: id, name: '测试根', mimeType: 'application/vnd.google-apps.folder', trashed: false, capabilities: { canAddChildren: true } }) },
      // out.perms = 文件夹现在的共享名单；加 / 移除都真的改它
      Permissions: {
        list: () => ({ permissions: out.perms.slice() }),
        create: (p) => { out.perms.push(Object.assign({ id: 'p' + (++driveSeq) }, p)); },
        remove: (f, id) => { out.perms = out.perms.filter((p) => p.id !== id); }
      }
    },
    People: {
      People: {
        searchDirectoryPeople: (args) => {
          dir.calls++;
          if (dir.fail) throw new Error('（测试）通讯录查不到');
          const q = String(args.query || '').toLowerCase();
          const people = Object.keys(dir.people).filter((m) => m.toLowerCase().includes(q)).map((m) => ({
            names: [{ displayName: dir.people[m], metadata: { primary: true } }],
            emailAddresses: [{ value: m }]
          }));
          return people.length ? { people } : {};
        },
        // 整个通讯录（批量用）：一页 pageSize 人，nextPageToken 翻页
        listDirectoryPeople: (args) => {
          dir.listCalls++;
          if (dir.fail) throw new Error('（测试）通讯录读不到');
          const all = Object.keys(dir.people), size = args.pageSize || 1000, from = Number(args.pageToken || 0);
          const people = all.slice(from, from + size).map((m) => ({
            names: [{ displayName: dir.people[m], metadata: { primary: true } }],
            emailAddresses: [{ value: m }]
          }));
          return from + size < all.length ? { people, nextPageToken: String(from + size) } : { people };
        }
      }
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    CacheService: { getScriptCache: () => cache },
    Utilities: {
      formatDate,
      base64Encode: (b) => Buffer.from(b).toString('base64'),
      base64EncodeWebSafe: (s) => Buffer.from(String(s)).toString('base64url'),
      base64Decode: (s) => Array.from(Buffer.from(s, 'base64')).map((x) => (x > 127 ? x - 256 : x)),
      newBlob: (bytes, type, name) => ({ getBytes: () => bytes, getName: () => name, getContentType: () => type })
    },
    ScriptApp: {
      AuthMode: { FULL: 'FULL' }, AuthorizationStatus: { REQUIRED: 'REQUIRED', NOT_REQUIRED: 'NOT_REQUIRED' },
      getAuthorizationInfo: () => ({ getAuthorizationStatus: () => out.auth, getAuthorizationUrl: () => 'https://accounts.google.test/auth' }),
      getService: () => ({ getUrl: () => 'https://script.google.com/a/macros/school.test/s/TEST/exec' }),
      getProjectTriggers: () => triggers.slice(),
      newTrigger: (fn) => {
        const b = { timeBased: () => b, everyDays: () => b, atHour: () => b, create: () => { const t = { getHandlerFunction: () => fn, getUniqueId: () => 'trig' + triggers.length }; triggers.push(t); return t; } };
        return b;
      }
    }
  };
  Object.assign(out, {
    stubs, ss, drive, props, cache, triggers, dir, DEPLOYER,
    setMe(email) { me = email; }
  });
  return out;
}

/** 合成 JPEG：开头 FF D8 FF，后面随便填 */
function fakeJpegB64(n) {
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0].concat(new Array(n || 40).fill(7))).toString('base64');
}

module.exports = { fakeGoogle, fakeJpegB64, fakeSession, DEPLOYER };
