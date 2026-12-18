/**
 * Directory.gs — 查学校 Google 通讯录里的姓名（维护者定 2026-12-17；姓名一律从通讯录自动取 2026-12-18，lang-apps-script 第 8 节）。
 * 网页以部署者身份执行，后端只知道使用者的邮箱；用 People 进阶服务按邮箱查学校网域的通讯录，取 Google 上显示的名字。
 *  - directoryName_(邮箱)：查一个人，快取 6 小时；查不到或出错回 ''，不报错、不挡网页。
 *  - directoryMap_()：整批（批量贴上几十人以上）一次读整个通讯录，读不到回 null。
 *  - userLabel_(邮箱)：页脚「登入者：姓名(电邮)」；姓名先从通讯录，再看教师 / 管理员名单，都没有只显示电邮。
 * 只用来「显示 / 保存姓名」，绝不用来判断权限（权限只看邮箱）。
 * 需要：appsscript.json 的 People 进阶服务（peopleapi v1）+ directory.readonly 权限；网域要开「通讯录共享」。
 */

const DIRECTORY_CACHE_SEC = 6 * 3600;   // 查到 / 查不到都记 6 小时（改了 Google 名字，最多 6 小时后才带出新的）
const DIRECTORY_ERROR_CACHE_SEC = 600;  // 出错只记 10 分钟
const DIRECTORY_BATCH_MIN = 20;         // 批量超过这么多人，改成一次读整个通讯录

function directoryName_(email) {
  email = normEmail_(email);
  if (!email) return '';
  const cache = CacheService.getScriptCache();
  const key = 'dirname:' + APP_VERSION + ':' + email;   // 带版本号：换版本就重新查（lang-apps-script 第 3 节）
  const hit = cache.get(key);
  if (hit != null) return hit === '-' ? '' : hit;
  let name = '', sec = DIRECTORY_CACHE_SEC;
  try {
    if (typeof People === 'undefined') throw new Error('没有启用 People 进阶服务');
    const resp = People.People.searchDirectoryPeople({
      query: email,
      readMask: 'names,emailAddresses',
      sources: ['DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE'],
      pageSize: 5
    });
    name = directoryNameFrom_(resp, email);
  } catch (err) {
    console.warn('查通讯录姓名失败：' + (err && err.message));
    sec = DIRECTORY_ERROR_CACHE_SEC;
  }
  cache.put(key, name || '-', sec);
  return name;
}

/** 整个学校通讯录 { 邮箱: 姓名 }（listDirectoryPeople 翻页）。读不到（没开、没授权、出错）回 null，不报错。 */
function directoryMap_() {
  try {
    if (typeof People === 'undefined') throw new Error('没有启用 People 进阶服务');
    const map = {};
    let token = '';
    for (let page = 0; page < 50; page++) {
      const args = { readMask: 'names,emailAddresses', sources: ['DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE'], pageSize: 1000 };
      if (token) args.pageToken = token;
      const resp = People.People.listDirectoryPeople(args) || {};
      (resp.people || []).forEach(function (p) {
        (p.emailAddresses || []).forEach(function (m) {
          const e = normEmail_(m && m.value);
          if (e && !map[e]) {
            const n = directoryNameFrom_({ people: [p] }, e);
            if (n) map[e] = n;
          }
        });
      });
      token = resp.nextPageToken || '';
      if (!token) break;
    }
    return map;
  } catch (err) {
    console.warn('整批读通讯录失败：' + (err && err.message));
    return null;
  }
}

/** 一批邮箱的通讯录姓名 { 邮箱: 姓名 }（查不到的不在里面）。人多时一次读整个通讯录，人少时一个一个查（有快取）。 */
function directoryNames_(emails) {
  const out = {};
  if (emails.length > DIRECTORY_BATCH_MIN) {
    const map = directoryMap_() || {};
    emails.forEach(function (e) { if (map[e]) out[e] = map[e]; });
  } else {
    emails.forEach(function (e) { const n = directoryName_(e); if (n) out[e] = n; });
  }
  return out;
}

/** 名单里存的姓名（通讯录查不到时的退路）：先教师表，再管理员表。数据库还没设好就回 ''。 */
function listName_(email) {
  try {
    const defs = [SHEETS.TEACHERS, SHEETS.ADMINS];
    for (let i = 0; i < defs.length; i++) {
      const r = readTable_(defs[i]).rows.filter(function (x) { return normEmail_(x['邮箱']) === email; })[0];
      if (r && String(r['姓名'] || '').trim()) return String(r['姓名']).trim();
    }
  } catch (err) {
    // 数据库还没设好：没有退路，只显示电邮
  }
  return '';
}

/** 页脚「登入者：」后面的字：姓名(电邮)，半角括号、不空格；没有姓名只显示电邮；没有邮箱回 ''。 */
function userLabel_(email) {
  email = normEmail_(email);
  if (!email) return '';
  return userLabelFrom_(directoryName_(email) || listName_(email), email);
}
