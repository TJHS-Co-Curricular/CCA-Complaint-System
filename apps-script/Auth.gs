/**
 * Auth.gs — 认人和权限检查。每个给网页调用的函数第一行都要调用 ctx_() 或 adminCtx_()。
 *  - 拿不到邮箱（不是学校账号）→ 拒绝
 *  - 符合 BLOCKED_EMAIL_REGEX 的账号 →「本系统仅供教师使用」
 *  - 管理员：系统账号（部署者）固定是。其他人：接上统一权限 = 看「联课处应用中心」（Central.gs）；
 *    没接上 = 「管理员」表里状态不是「停用」的人，或 Script Properties 的 BOOTSTRAP_ADMIN
 */

let adminSetMemo_ = null;

/** 挡下非管理员时的讯息（lang-apps-script 第 2 节：不叫人去名单登记） */
const ADMIN_ONLY_MSG = '这个页面 / 动作只有管理员能用。';
/** 管理员表「状态」栏：停用的人不算管理员（不删除那一行） */
const ADMIN_DISABLED = '停用';

function currentEmail_() {
  return normEmail_(Session.getActiveUser().getEmail());
}

/** 一般使用者的检查（老师页面的所有函数用）。 */
function ctx_() {
  const email = currentEmail_();
  if (!email) throw userError_('请先用学校 Google 账号登入。');
  const settings = getSettings_();
  if (isBlockedEmail_(email, settings.BLOCKED_EMAIL_REGEX, defaultBlockedRegex_())) throw userError_(BLOCKED_MSG);
  return { email: email, settings: settings, isAdmin: isAdmin_(email) };
}

/** 管理员的检查（Admin 页面的所有函数用）。 */
function adminCtx_() {
  const c = ctx_();
  if (!c.isAdmin) throw userError_(ADMIN_ONLY_MSG);
  return c;
}

function adminSet_() {
  if (adminSetMemo_) return adminSetMemo_;
  const set = {};
  const sys = systemEmail_();
  if (sys) set[sys] = true;
  if (centralUrl_()) {
    try { centralAdmins_().forEach(function (a) { set[a.email] = true; }); }
    catch (e) { console.error('读不到统一权限：' + e.message); }   // 只剩系统账号，绝不退回旧名单
    adminSetMemo_ = set;
    return set;
  }
  const boot = normEmail_(PropertiesService.getScriptProperties().getProperty('BOOTSTRAP_ADMIN'));
  if (boot) set[boot] = true;
  try {
    readTable_(SHEETS.ADMINS).rows.forEach(function (r) {
      const e = normEmail_(r['邮箱']);
      if (e && String(r['状态'] || '').trim() !== ADMIN_DISABLED) set[e] = true;   // 「停用」的不算
    });
  } catch (e) {
    // 数据库还没设好时，只有 BOOTSTRAP_ADMIN 算管理员
  }
  adminSetMemo_ = set;
  return set;
}

function isAdmin_(email) {
  return !!adminSet_()[normEmail_(email)];
}

/** 程序绑在哪一份试算表（扩展程序 › Apps Script 建立的）；独立脚本 = null */
function boundSs_() {
  try { return SpreadsheetApp.getActiveSpreadsheet() || null; } catch (e) { return null; }
}

/**
 * 是不是系统账号本人（在编辑器执行 setup()、或按试算表选单时成立）。
 * 按选单时「执行的人」就是按的人，谁按都会成立；所以绑在试算表的程序，还要是试算表的拥有者。
 */
function isDeployer_() {
  const eff = normEmail_(Session.getEffectiveUser().getEmail());
  const act = currentEmail_();
  if (!eff || eff !== act) return false;
  const ss = boundSs_();
  if (!ss) return true;
  try { const o = ss.getOwner(); return !!o && normEmail_(o.getEmail()) === act; } catch (e) { return false; }
}
