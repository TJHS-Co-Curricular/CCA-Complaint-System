/**
 * Main.gs — 网页入口：doGet() 按 ?page= 决定显示哪一页；include_() 把样式 / JS 文件嵌进页面。
 *  - 默认：老师页面（提交投诉、我的投诉）
 *  - ?page=admin：管理页面（非管理员只看到「这个页面 / 动作只有管理员能用」+ 页脚登入者，不送任何资料）
 *  - ?page=admin&id=编号：管理页一打开就显示那则投诉（导出的「照片链接」用）
 *  - ?tab=…：一打开就切到哪一个分页（顶部导航列的链接用，例：?tab=mine）；不认得的用第一个
 * 顶部导航列（70-web-ui 第 6 节，维护者定 2026-12-17，本项目用方案甲）：提交投诉 · 我的投诉 · 管理（最后一个，只有管理员的网页里才有）。
 * 页面打开后，数据一律由网页调用后端函数取得；每个后端函数都会再检查一次权限。
 */

/** 每一页可以用 ?tab= 指定的分页，第一个是默认 */
const PAGE_TABS_ = {
  teacher: ['submit', 'mine'],
  admin: ['list', 'stats', 'lists', 'settings', 'logs']
};

function pageTab_(view, tab) {
  const list = PAGE_TABS_[view] || [];
  return list.indexOf(String(tab || '')) >= 0 ? String(tab) : (list[0] || '');
}

function doGet(e) {
  const p = (e && e.parameter) || {};
  const want = p.page === 'admin' ? 'admin' : 'teacher';
  let view = want, message = '', c = null;
  try {
    c = ctx_();
    if (want === 'admin' && !c.isAdmin) { view = 'noaccess'; message = ADMIN_ONLY_MSG; }
  } catch (err) {
    view = 'noaccess';
    message = err && err.name === 'UserError' ? err.message : '系统出错：' + (err && err.message);
    if (!(err && err.name === 'UserError')) console.error('doGet 出错：' + (err && err.stack));
  }
  const file = view === 'admin' ? 'PageAdmin' : view === 'teacher' ? 'PageTeacher' : 'PageNoAccess';
  const t = HtmlService.createTemplateFromFile(file);
  t.appName = APP_NAME;
  t.appVersion = APP_VERSION;
  t.year = new Date().getFullYear();
  t.message = message;
  // 页脚「登入者：姓名(电邮)」：后端算好直接放进页面，不等网页再叫后端（lang-apps-script 第 8 节，维护者定 2026-12-17）
  // 被挡的账号也显示（方便报给管理员）；拿不到邮箱就不显示。查通讯录出错不挡网页。
  t.me = '';
  try { t.me = userLabel_(c ? c.email : currentEmail_()); } catch (err) { t.me = ''; }
  // 顶栏：要不要显示「管理」链接、一打开切到哪个分页（都在后端决定，老师的网页里根本没有管理链接）
  t.isAdmin = !!(c && c.isAdmin && view !== 'noaccess');
  t.tab = pageTab_(view, p.tab);
  t.openId = view === 'admin' && /^[A-Za-z]{1,6}\d{4}-\d{1,9}$/.test(String(p.id || '')) ? String(p.id) : '';
  // 网页在 Google 的内框（googleusercontent.com）里执行，相对网址会跳错地方，所以链接一律用完整网址
  t.appUrl = ScriptApp.getService().getUrl();
  return t.evaluate()
    .setTitle(APP_SHORT + ' · 循人中学联课活动处')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** 在 HTML 模板里用 <?!= include_('Theme') ?> 嵌入其它文件。只接受固定的几个名字。名字以 _ 结尾：网页的 google.script.run 叫不到。 */
function include_(name) {
  if (!/^(Theme|Busy|Account|Js[A-Za-z]+)$/.test(String(name))) throw new Error('include_：不接受的文件名 ' + name);
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}
