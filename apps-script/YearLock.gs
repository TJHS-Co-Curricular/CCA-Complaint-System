/**
 * YearLock.gs — 年份锁：只读「联课处应用中心」的「年份」分页（维护者定 2026-12-30）。
 *  - 看投诉的「学年」栏（= 编号里的年份，公历年），不是今天的日期；新提交看今天是哪一年。
 *  - 那一年「锁住」→ 上传照片、提交、撤回、改备注、作废、恢复、永久删除都不能动（管理员、系统账号也一样）。
 *  - 照常：查看、统计、导出、名单、系统设置（不分年份）、每天清理暂存照片。
 *  - 没接上应用中心 = 不锁；应用中心还没有「年份」分页 = 从来没锁过。
 *  - 接上了但读不到、格式版本不认得 → 先不让保存，看资料照常（各系统一样）。
 */

const YEAR_LOCK_TAB = '年份', YEAR_LOCK_ON = '锁住';
const YEAR_LOCK_TTL = 60;   // 秒：在应用中心锁住 / 解锁，最多 1 分钟后生效

/** 纯计算：「年份」整页的值 → 锁住的年份 ['2026', …]。同一年只认第一行 */
function yearLockParse_(values) {
  const text = function (x) { return String(x === null || x === undefined ? '' : x).trim(); };
  const head = (values[0] || []).map(text), y = head.indexOf('年份'), s = head.indexOf('状态'), seen = {}, out = [];
  if (y < 0 || s < 0) throw new Error('应用中心的「' + YEAR_LOCK_TAB + '」没有「年份」「状态」这两栏');
  values.slice(1).forEach(function (r) {
    const k = text(r[y]);
    if (!/^20\d\d$/.test(k) || seen[k]) return;
    seen[k] = true;
    if (text(r[s]) === YEAR_LOCK_ON) out.push(k);
  });
  return out.sort();
}

/** 直接读（出错会抛错） */
function yearLockFetch_(url) {
  const ss = centralOpen_(url);
  const sh = ss.getSheetByName(YEAR_LOCK_TAB);
  return sh ? yearLockParse_(sh.getDataRange().getValues()) : [];
}

/** 现在锁住的年份 {list, error}；读不到不缓存、不抛错。error 有值 = 不知道有没有锁 */
function yearLocks_() {
  const url = centralUrl_();
  if (!url) return { list: [], error: '' };
  const cache = CacheService.getScriptCache(), key = 'years:' + centralId_(url), hit = cache.get(key);
  if (hit) return { list: JSON.parse(hit), error: '' };
  let list;
  try { list = yearLockFetch_(url); }
  catch (e) {
    console.error('读不到应用中心的年份锁：' + (e && e.message));
    return { list: [], error: String(e && e.message || e) };
  }
  cache.put(key, JSON.stringify(list), YEAR_LOCK_TTL);
  return { list: list, error: '' };
}

/** 纯计算：这一年能不能改，'' = 可以；不可以 = 中文原因。locks = yearLocks_() 的结果 */
function yearLockText_(year, locks) {
  if (locks.error) return '现在读不到联课处应用中心，不知道 ' + year + ' 年有没有锁住，先不能保存。请稍后再试。（' + locks.error + '）';
  if (locks.list.indexOf(String(year)) >= 0) return year + ' 年已经锁住，只能看不能改。真的要改，请系统账号到「联课处应用中心 › 系统设定 › 年份」解锁。';
  return '';
}

/** 写入之前叫：那一年不能改就抛错 */
function requireYearOpen_(year) {
  const why = yearLockText_(year, yearLocks_());
  if (why) throw userError_(why);
}

/** 一笔投诉算哪一年：「学年」栏 → 编号里的年份 → 提交时间 */
function complaintYear_(r) {
  const y = String(r['学年']).trim();
  if (/^20\d\d$/.test(y)) return y;
  const m = /(20\d\d)-\d+$/.exec(String(r['编号']));
  return m ? m[1] : fmtDate_(r['提交时间']).slice(0, 4);
}
