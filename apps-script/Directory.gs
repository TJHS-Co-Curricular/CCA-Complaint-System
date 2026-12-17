/**
 * Directory.gs — 查学校 Google 通讯录里老师的姓名（维护者定 2026-12-17）。
 * 网页以部署者身份执行，后端只知道使用者的邮箱；用 People 进阶服务按邮箱查学校网域的通讯录，取 Google 上显示的名字。
 * 只用来「带出」名单上还没有的老师的姓名，老师可以改；查不到或出错就回 ''，让老师自己填（不影响提交）。
 * 需要：appsscript.json 的 People 进阶服务（peopleapi v1）+ directory.readonly 权限；网域要开「通讯录共享」。
 */

const DIRECTORY_CACHE_SEC = 6 * 3600;   // 查到 / 查不到都记 6 小时（改了 Google 名字，最多 6 小时后才带出新的）
const DIRECTORY_ERROR_CACHE_SEC = 600;  // 出错只记 10 分钟

function directoryName_(email) {
  email = normEmail_(email);
  if (!email) return '';
  const cache = CacheService.getScriptCache();
  const key = 'dirname:' + email;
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
