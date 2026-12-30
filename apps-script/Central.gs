/**
 * Central.gs — 统一权限：管理员从「联课处应用中心」（CCA-Portal）的「权限」分页读（全局规范 lang-apps-script-permission.md，维护者定 2026-12-18）。
 *  - 开关：Script Property CENTRAL_PERM_URL（名单管理 › 管理员，只有系统账号能填）。空白 = 照用自己的「管理员」表 + BOOTSTRAP_ADMIN。
 *  - 接上之后：谁是管理员只看应用中心 complaint 那一栏，只读不写回去；「管理员」表和 BOOTSTRAP_ADMIN 留着不用，清空网址就退回。
 *  - 读不到（网址错、没权限、少了栏、格式版本不认得）→ 除了系统账号，没有人是管理员。绝不退回旧名单。老师照样看得到自己的投诉，但先不能提交（YearLock.gs）。
 *  - 照片只经过网页看（维护者定 2026-12-18，选方案 A）：接上时移除管理员在照片文件夹的查看者权限，之后也不再加；网页和导出不给 Drive 链接。
 * 系统账号 = 部署者（网页以他的身份执行）。用 SpreadsheetApp.openById 读：本来就有试算表权限，不用重新授权。
 */

/** 本系统在应用中心的系统代码。交付后不改 */
const APP_PERM_CODE = 'complaint';
const CENTRAL_PROP = 'CENTRAL_PERM_URL';
/** 应用中心「设定」分页的「共用格式版本」：比这个大 = 格式改了，当成读不到（lang-apps-script-permission.md，维护者定 2026-12-30） */
const PORTAL_FORMAT = 1;
const CENTRAL_TTL = 60;   // 秒：在应用中心改了，最多 1 分钟后生效
const CENTRAL_LOCKED_MSG = '本系统已接上统一权限，请到「联课处应用中心 › 系统设定 › 权限」改。';

function systemEmail_() {
  return normEmail_(Session.getEffectiveUser().getEmail());
}

function centralUrl_() {
  return String(PropertiesService.getScriptProperties().getProperty(CENTRAL_PROP) || '').trim();
}

function centralId_(url) {
  const m = /^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,})/.exec(String(url || '').trim());
  return m ? m[1] : '';
}

/** 纯计算：「权限」整页的值 → { 邮箱: {role, name} }。同一个邮箱只认第一行；状态不是「使用中」= 没有角色 */
function centralParse_(values, code) {
  const text = function (x) { return String(x === null || x === undefined ? '' : x).trim(); };
  const head = (values[0] || []).map(text), at = {}, out = {};
  ['邮箱', '姓名', '状态', code].forEach(function (h) {
    at[h] = head.indexOf(h);
    if (at[h] < 0) throw new Error('统一权限的「权限」分页没有「' + h + '」这一栏');
  });
  values.slice(1).forEach(function (r) {
    const email = normEmail_(r[at['邮箱']]);
    if (!email || Object.prototype.hasOwnProperty.call(out, email)) return;
    out[email] = { role: text(r[at['状态']]) === '使用中' ? text(r[at[code]]) : '', name: text(r[at['姓名']]) };
  });
  return out;
}

/** 应用中心「设定」整页 → {项目: 值}。同一项只认第一行 */
function centralSet_(ss) {
  const sh = ss.getSheetByName('设定');
  if (!sh) throw new Error('那份试算表没有「设定」分页');
  const text = function (x) { return String(x === null || x === undefined ? '' : x).trim(); }, out = {};
  const v = sh.getDataRange().getValues(), head = (v[0] || []).map(text), k = head.indexOf('项目'), c = head.indexOf('值');
  if (k < 0 || c < 0) throw new Error('应用中心的「设定」没有「项目」「值」这两栏');
  v.slice(1).forEach(function (r) { const x = text(r[k]); if (x && out[x] === undefined) out[x] = text(r[c]); });
  return out;
}

/** 打开应用中心，并先检查「共用格式版本」：没有这一行 = 1；比认得的大、不是数字 → 抛错。权限、学会、年份都从这里打开 */
function centralOpen_(url) {
  const id = centralId_(url);
  if (!id) throw new Error('网址要像 https://docs.google.com/spreadsheets/d/…');
  const ss = SpreadsheetApp.openById(id), ver = centralSet_(ss)['共用格式版本'] || '';
  if (!(Number(ver || 1) <= PORTAL_FORMAT)) throw new Error('应用中心的格式改了（共用格式版本 ' + ver + '，这个系统只认得 ' + PORTAL_FORMAT + '），请更新这个系统');
  return ss;
}

/** 直接读（出错会抛错）：保存网址时用来检查 */
function centralFetch_(url) {
  const sh = centralOpen_(url).getSheetByName('权限');
  if (!sh) throw new Error('那份试算表没有「权限」分页');
  return centralParse_(sh.getDataRange().getValues(), APP_PERM_CODE);
}

/** 应用中心的管理员 [{email, name}]。读到才缓存 1 分钟；读不到会抛错，也不缓存 */
function centralAdmins_() {
  const url = centralUrl_(), key = 'central:' + centralId_(url), cache = CacheService.getScriptCache();
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  const all = centralFetch_(url);
  const list = Object.keys(all).filter(function (e) { return all[e].role === '管理员'; }).sort()
    .map(function (e) { return { email: e, name: all[e].name }; });
  cache.put(key, JSON.stringify(list), CENTRAL_TTL);
  return list;
}

/** 这个人能不能拿到 Drive 的直接链接：没接上 = 管理员都可以；接上后只有系统账号 */
function photoDirect_(c) {
  return c.isAdmin && (!centralUrl_() || c.email === systemEmail_());
}

/** 给「名单管理 › 管理员」看的状态。网址只给系统账号 */
function centralStatus_(me) {
  const url = centralUrl_(), isSystem = me === systemEmail_();
  const out = { on: !!url, isSystem: isSystem, admins: [], error: '' };
  if (!url) return out;
  if (isSystem) out.url = url;
  try { out.admins = centralAdmins_(); } catch (e) { out.error = '读不到统一权限，现在只有系统账号能打开管理页面：' + e.message; }
  return out;
}

/** 除了系统账号，还有谁能直接打开照片文件夹（个人、群组、网域、公开），列出来给系统账号手动处理 */
function photoFolderOthers_(folderId) {
  return listPermissions_(folderId).filter(function (p) { return normEmail_(p.emailAddress) !== systemEmail_(); })
    .map(function (p) { return (p.emailAddress || (p.type === 'anyone' ? '知道链接的任何人' : '整个网域')) + '（' + p.role + '）'; });
}

/** 接上时：移除本系统加过的查看者（「管理员」表里的人，含停用的，加 BOOTSTRAP_ADMIN）。回传要提醒的事 */
function closePhotoFolder_(folderId, operator) {
  if (!folderId) return [];
  const warnings = [], emails = {};
  readTable_(SHEETS.ADMINS).rows.forEach(function (r) { emails[normEmail_(r['邮箱'])] = true; });
  emails[normEmail_(PropertiesService.getScriptProperties().getProperty('BOOTSTRAP_ADMIN'))] = true;
  Object.keys(emails).filter(function (e) { return e && e !== systemEmail_(); }).forEach(function (e) {
    const r = revokeViewer_(folderId, e);
    log_(operator, 'Drive权限', '', e + '：' + r.note);
    if (!r.ok) warnings.push(e + '：' + r.note);
  });
  try {
    const left = photoFolderOthers_(folderId);
    if (left.length) warnings.push('这些还能直接打开照片文件夹，需要的话请到 Drive 手动移除：' + left.join('、'));
  } catch (err) { warnings.push('没办法检查照片文件夹的共享名单：' + err.message); }
  return warnings;
}

/* ======================= 学会名单：也从应用中心读（「学会」分页，维护者定 2026-12-18） =======================
 *  - 「班级学会」里的学会改从应用中心读；班级另外按一次才改用（见下面「班级名单」）。
 *  - 一次性开关：管理员看过对照，按「改用应用中心的名单」才开始用（adminConnectClubs）。清空统一权限网址就退回自己的。
 *  - 读不到 → 照用上一次读到的（和权限相反：老师要照常可以提交）。只读，不写回去。
 *  - 旧投诉记录存的是当时的学会名称，不会跟着改。
 */

const CLUBS_TTL = 300;                  // 秒：应用中心改了学会，大约 5 分钟后生效
const CLUBS_COPY = 'CENTRAL_CLUBS';     // Script Property：上一次读到的名单；有值 = 已经改用
const CLUBS_LOCKED_MSG = '学会名单由应用中心统一管理，请到「联课处应用中心 › 系统设定 › 学会」改。';

/** 纯计算：「学会」整页的值 → [{code, name, on}]，按代码排。同一代码只认第一行 */
function clubsParse_(values) {
  const text = function (x) { return String(x === null || x === undefined ? '' : x).trim(); };
  const head = ((values || [])[0] || []).map(text), at = {}, seen = {}, out = [];
  ['代码', '学会名称', '状态'].forEach(function (h) {
    at[h] = head.indexOf(h);
    if (at[h] < 0) throw new Error('应用中心的「学会」分页没有「' + h + '」这一栏');
  });
  values.slice(1).forEach(function (r) {
    const code = text(r[at['代码']]).toUpperCase(), name = text(r[at['学会名称']]);
    if (!code || !name || seen[code]) return;
    seen[code] = true;
    out.push({ code: code, name: name, on: text(r[at['状态']]) === '使用中' });
  });
  if (!out.length) throw new Error('应用中心的「学会」分页还是空的');
  return out.sort(function (a, b) { return a.code < b.code ? -1 : a.code > b.code ? 1 : 0; });
}

/** 直接读（出错会抛错） */
function clubsFetch_() {
  if (!centralUrl_()) throw new Error('还没有接上统一权限');
  const sh = centralOpen_(centralUrl_()).getSheetByName('学会');
  if (!sh) throw new Error('应用中心还没有「学会」分页，请到那份试算表按一次「初始化 / 修复分页」');
  return clubsParse_(sh.getDataRange().getValues());
}

function clubsCopy_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(CLUBS_COPY) || 'null'); } catch (e) { return null; }
}

/** 已经改用应用中心的名单 → 名单；还没 → null */
function clubsCentral_() {
  const copy = clubsCopy_();
  if (!copy || !centralUrl_()) return null;
  const key = 'clubs:' + centralId_(centralUrl_()), cache = CacheService.getScriptCache(), hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  let list = copy;
  try {
    list = clubsFetch_();
    if (JSON.stringify(list) !== JSON.stringify(copy)) PropertiesService.getScriptProperties().setProperty(CLUBS_COPY, JSON.stringify(list));
  } catch (e) { console.error('读不到应用中心的学会名单，照用上一次的：' + e.message); }
  cache.put(key, JSON.stringify(list), CLUBS_TTL);   // 读不到也存：不要每个人打开都再等一次
  return list;
}

/** 班级学会（只读用）：改用了的那一种来自应用中心，还没改用的来自本系统。同名的学会只留一个，使用中优先 */
function unitRows_() {
  let rows = readTable_(SHEETS.UNITS).rows;
  const list = clubsCentral_(), cls = classesCentral_();
  if (list) {
    const by = {};
    list.forEach(function (c) { const k = normKey_(c.name); if (!by[k] || (c.on && !by[k].on)) by[k] = c; });
    rows = rows.filter(function (u) { return String(u['类型']) !== '学会'; })
      .concat(Object.keys(by).map(function (k) { return { '代码': by[k].code, '名称': by[k].name, '类型': '学会', '启用': by[k].on ? 'yes' : 'no' }; }));
  }
  if (cls) {
    rows = rows.filter(function (u) { return String(u['类型']) !== '班级'; })
      .concat(cls.list.map(function (n) { return { '名称': n, '类型': '班级', '启用': 'yes' }; }));
  }
  return rows;
}

/** 给「名单管理」看：接上没有；还没 → 照名称对照，onlyHere = 只有这里有，onlyCentral = 只有应用中心有 */
function clubsState_() {
  if (!centralUrl_()) return { can: false, on: false };
  const out = { can: true, on: !!clubsCopy_(), error: '', count: 0, onlyHere: [], onlyCentral: [] };
  try {
    const list = clubsFetch_(), theirs = {}, mine = {};
    out.count = list.length;
    if (out.on) return out;
    list.forEach(function (c) { if (c.on) theirs[normKey_(c.name)] = true; });
    readTable_(SHEETS.UNITS).rows.forEach(function (u) {
      if (String(u['类型']) !== '学会' || parseBool_(u['启用']) === false) return;
      mine[normKey_(u['名称'])] = true;
      if (!theirs[normKey_(u['名称'])]) out.onlyHere.push(String(u['名称']));
    });
    out.onlyCentral = list.filter(function (c) { return c.on && !mine[normKey_(c.name)]; }).map(function (c) { return c.code + ' ' + c.name; });
  } catch (e) { out.error = e.message; }
  return out;
}

/** 学会 / 班级由应用中心管理时，不让从这里改 */
function unitLocked_(type) {
  if (type === '学会' && clubsCentral_()) throw userError_(CLUBS_LOCKED_MSG);
  if (type === '班级' && classesCentral_()) throw userError_(CLASSES_LOCKED_MSG);
}

/* ======================= 班级名单：从应用中心的学生资料整理（维护者定 2026-12-30） =======================
 *  - 应用中心没有班级名单：读「设定 › 学生资料试算表」的「学生」分页，今年的班级去掉重复。
 *    今年还没有学生 → 用最近一年的（年初还没导入时，老师照样有班级可选）；明年的先不用。
 *  - 只读「年份」「班级」两栏，不读、不存学生的姓名和学号。
 *  - 一次性开关，和学会分开：管理员看过对照，按一次才开始用（adminConnectClasses）。清空统一权限网址就退回自己的。
 *  - 读不到 → 照用上一次读到的。旧投诉记录存的是当时的班级名称，不会跟着改。
 */

const CLASSES_COPY = 'CENTRAL_CLASSES';   // Script Property：上一次读到的 {year, list, mark}；有值 = 已经改用
const CLASSES_LOCKED_MSG = '班级名单由应用中心统一管理（照学生资料的班级），请到「联课处应用中心 › 学生」改。';

/** 纯计算：[[年份, 班级], …] → {year, list}：thisYear 或之前最近、有班级的那一年；同名只留一个 */
function classesPick_(pairs, thisYear) {
  const by = {};
  pairs.forEach(function (p) {
    const y = String(p[0] == null ? '' : p[0]).trim(), n = String(p[1] == null ? '' : p[1]).trim();
    if (!/^20\d\d$/.test(y) || Number(y) > Number(thisYear) || !n) return;
    by[y] = by[y] || {};
    if (!by[y][normKey_(n)]) by[y][normKey_(n)] = n;
  });
  const year = Object.keys(by).sort().pop();
  if (!year) throw new Error('应用中心还没有今年或之前的学生班级');
  return { year: year, list: Object.keys(by[year]).map(function (k) { return by[year][k]; }).sort() };
}

/** 直接读（出错会抛错）。copy = 上一次读到的：学生资料没有改过、也还是同一年，就不再读整份 */
function classesFetch_(copy) {
  if (!centralUrl_()) throw new Error('还没有接上统一权限');
  const set = centralSet_(centralOpen_(centralUrl_())), id = centralId_(set['学生资料试算表']), thisYear = yearOf_(new Date());
  if (!id) throw new Error('应用中心还没有建立学生资料');
  const stamp = set['学生资料更新时间'] || '', mark = [id, stamp, thisYear].join('|');
  if (copy && stamp && copy.mark === mark) return copy;
  const sh = SpreadsheetApp.openById(id).getSheetByName('学生');
  if (!sh) throw new Error('应用中心的学生资料没有「学生」分页');
  const n = sh.getLastRow() - 1;
  if (n < 1) throw new Error('应用中心的学生名单是空的');
  const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
  const col = function (h) {
    const i = head.indexOf(h);
    if (i < 0) throw new Error('应用中心的「学生」没有「' + h + '」这一栏');
    return sh.getRange(2, i + 1, n, 1).getValues();
  };
  const years = col('年份'), names = col('班级');
  const out = classesPick_(years.map(function (y, i) { return [y[0], names[i][0]]; }), thisYear);
  out.mark = mark;
  return out;
}

function classesCopy_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(CLASSES_COPY) || 'null'); } catch (e) { return null; }
}

/** 已经改用应用中心的班级 → {year, list}；还没 → null */
function classesCentral_() {
  const copy = classesCopy_();
  if (!copy || !centralUrl_()) return null;
  const key = 'classes:' + centralId_(centralUrl_()), cache = CacheService.getScriptCache(), hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  let now = copy;
  try {
    now = classesFetch_(copy);
    if (JSON.stringify(now) !== JSON.stringify(copy)) PropertiesService.getScriptProperties().setProperty(CLASSES_COPY, JSON.stringify(now));
  } catch (e) { console.error('读不到应用中心的班级，照用上一次的：' + e.message); }
  cache.put(key, JSON.stringify(now), CLUBS_TTL);   // 读不到也存：不要每个人打开都再等一次
  return now;
}

/** 给「名单管理」看：和 clubsState_ 一样，多了 year（用的是哪一年的班级）、thisYear */
function classesState_() {
  if (!centralUrl_()) return { can: false, on: false };
  const copy = classesCopy_();
  const out = { can: true, on: !!copy, error: '', count: 0, year: copy ? copy.year : '', thisYear: String(yearOf_(new Date())), onlyHere: [], onlyCentral: [] };
  try {
    const now = classesFetch_(copy), theirs = {}, mine = {};
    out.count = now.list.length;
    if (out.on) { out.year = classesCentral_().year; return out; }   // 正在用的那一份，不是刚读到的
    out.year = now.year;
    now.list.forEach(function (n) { theirs[normKey_(n)] = true; });
    readTable_(SHEETS.UNITS).rows.forEach(function (u) {
      if (String(u['类型']) !== '班级' || parseBool_(u['启用']) === false) return;
      mine[normKey_(u['名称'])] = true;
      if (!theirs[normKey_(u['名称'])]) out.onlyHere.push(String(u['名称']));
    });
    out.onlyCentral = now.list.filter(function (n) { return !mine[normKey_(n)]; });
  } catch (e) { out.error = e.message; }
  return out;
}

/* ======================= 给网页调用（管理员） ======================= */

/** 改用应用中心的学会名单（只做一次） */
function adminConnectClubs() {
  const c = adminCtx_();
  return withLock_(function () {
    if (clubsCentral_()) throw userError_('已经改用应用中心的名单了。');
    let list;
    try { list = clubsFetch_(); } catch (e) { throw userError_('没有改用。' + e.message); }
    PropertiesService.getScriptProperties().setProperty(CLUBS_COPY, JSON.stringify(list));
    log_(c.email, '名单·班级学会', '', '学会改用应用中心的名单（' + list.length + ' 个）');
    return listsView_(c.email);
  });
}

/** 改用应用中心的班级（只做一次） */
function adminConnectClasses() {
  const c = adminCtx_();
  return withLock_(function () {
    if (classesCentral_()) throw userError_('已经改用应用中心的班级了。');
    let now;
    try { now = classesFetch_(null); } catch (e) { throw userError_('没有改用。' + e.message); }
    PropertiesService.getScriptProperties().setProperty(CLASSES_COPY, JSON.stringify(now));
    log_(c.email, '名单·班级学会', '', '班级改用应用中心的学生资料（' + now.year + ' 年，' + now.list.length + ' 班）');
    return listsView_(c.email);
  });
}

/* ======================= 给网页调用（系统账号） ======================= */

/** 接上 / 换 / 清空统一权限试算表的网址。接上时收回照片文件夹的查看者权限，清空时照旧名单加回去。 */
function adminSaveCentralUrl(url) {
  const c = adminCtx_();
  if (c.email !== systemEmail_()) throw userError_('统一权限试算表只有系统账号可以改。');
  const clean = String(url || '').trim();
  if (clean) {
    try { centralFetch_(clean); } catch (e) { throw userError_('没有保存。读不到统一权限试算表：' + e.message); }
  }
  return withLock_(function () {
    const old = centralUrl_(), folder = c.settings.ROOT_FOLDER_ID;
    let warnings = [];
    if (clean !== old) {
      PropertiesService.getScriptProperties().setProperty(CENTRAL_PROP, clean);
      adminSetMemo_ = null;
      log_(c.email, '改设置', '', clean ? '接上统一权限（管理员改从联课处应用中心读）' : '清空统一权限，退回自己的管理员名单');
      if (clean) warnings = closePhotoFolder_(folder, c.email);
      else if (folder) {
        const r = syncAllAdminsViewer_(folder, c.email);
        if (r.failed.length) warnings.push('以下管理员没能加回照片文件夹的查看者：' + r.failed.join('、'));
      }
    }
    return { lists: listsView_(c.email), warnings: warnings };
  });
}
