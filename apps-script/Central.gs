/**
 * Central.gs — 统一权限：管理员从「联课处应用中心」（CCA-Portal）的「权限」分页读（全局规范 lang-apps-script-permission.md，维护者定 2026-12-18）。
 *  - 开关：Script Property CENTRAL_PERM_URL（名单管理 › 管理员，只有系统账号能填）。空白 = 照用自己的「管理员」表 + BOOTSTRAP_ADMIN。
 *  - 接上之后：谁是管理员只看应用中心 complaint 那一栏，只读不写回去；「管理员」表和 BOOTSTRAP_ADMIN 留着不用，清空网址就退回。
 *  - 读不到（网址错、没权限、少了栏）→ 除了系统账号，没有人是管理员。绝不退回旧名单。老师提交投诉照常。
 *  - 照片只经过网页看（维护者定 2026-12-18，选方案 A）：接上时移除管理员在照片文件夹的查看者权限，之后也不再加；网页和导出不给 Drive 链接。
 * 系统账号 = 部署者（网页以他的身份执行）。用 SpreadsheetApp.openById 读：本来就有试算表权限，不用重新授权。
 */

/** 本系统在应用中心的系统代码。交付后不改 */
const APP_PERM_CODE = 'complaint';
const CENTRAL_PROP = 'CENTRAL_PERM_URL';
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

/** 直接读（出错会抛错）：保存网址时用来检查 */
function centralFetch_(url) {
  const id = centralId_(url);
  if (!id) throw new Error('网址要像 https://docs.google.com/spreadsheets/d/…');
  const sh = SpreadsheetApp.openById(id).getSheetByName('权限');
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
