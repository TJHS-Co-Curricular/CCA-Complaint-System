/**
 * Auth.gs — 认人和权限检查。每个给网页调用的函数第一行都要调用 ctx_() 或 adminCtx_()。
 *  - 拿不到邮箱（不是学校账号）→ 拒绝
 *  - 符合 BLOCKED_EMAIL_REGEX 的账号 →「本系统仅供教师使用」
 *  - 管理员 = 「管理员」表里的人，或 Script Properties 的 BOOTSTRAP_ADMIN
 */

let adminSetMemo_ = null;

function currentEmail_() {
  return normEmail_(Session.getActiveUser().getEmail());
}

/** 一般使用者的检查（老师页面的所有函数用）。 */
function ctx_() {
  const email = currentEmail_();
  if (!email) throw userError_('无法识别你的账号。请用学校的 Google 账号登录后再打开。');
  const settings = getSettings_();
  if (isBlockedEmail_(email, settings.BLOCKED_EMAIL_REGEX, defaultBlockedRegex_())) throw userError_(BLOCKED_MSG);
  return { email: email, settings: settings, isAdmin: isAdmin_(email) };
}

/** 管理员的检查（Admin 页面的所有函数用）。 */
function adminCtx_() {
  const c = ctx_();
  if (!c.isAdmin) throw userError_('没有权限。');
  return c;
}

function adminSet_() {
  if (adminSetMemo_) return adminSetMemo_;
  const set = {};
  const boot = normEmail_(PropertiesService.getScriptProperties().getProperty('BOOTSTRAP_ADMIN'));
  if (boot) set[boot] = true;
  try {
    readTable_(SHEETS.ADMINS).rows.forEach(function (r) {
      const e = normEmail_(r['邮箱']);
      if (e) set[e] = true;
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

/** 是不是部署者本人（在 Apps Script 编辑器里执行 setup() 时成立）。 */
function isDeployer_() {
  const eff = normEmail_(Session.getEffectiveUser().getEmail());
  const act = currentEmail_();
  return !!eff && eff === act;
}
