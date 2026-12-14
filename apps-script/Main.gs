/**
 * Main.gs — 网页入口：doGet() 按 ?page= 决定显示哪一页；include_() 把样式 / JS 文件嵌进页面。
 *  - 默认：老师页面（提交投诉、我的投诉）
 *  - ?page=admin：管理页面（非管理员只看到「没有权限」）
 * 页面打开后，数据一律由网页调用后端函数取得；每个后端函数都会再检查一次权限。
 */

function doGet(e) {
  const want = e && e.parameter && e.parameter.page === 'admin' ? 'admin' : 'teacher';
  let view = want, message = '';
  try {
    const c = ctx_();
    if (want === 'admin' && !c.isAdmin) { view = 'noaccess'; message = '没有权限。'; }
  } catch (err) {
    view = 'noaccess';
    message = err && err.name === 'UserError' ? err.message : '系统出错：' + (err && err.message);
    if (!(err && err.name === 'UserError')) console.error('doGet 出错：' + (err && err.stack));
  }
  const file = view === 'admin' ? 'PageAdmin' : view === 'teacher' ? 'PageTeacher' : 'PageNoAccess';
  const t = HtmlService.createTemplateFromFile(file);
  t.appTitle = APP_TITLE;
  t.appVersion = APP_VERSION;
  t.year = new Date().getFullYear();
  t.message = message;
  // 网页在 Google 的内框（googleusercontent.com）里执行，相对网址会跳错地方，所以链接一律用完整网址
  t.appUrl = ScriptApp.getService().getUrl();
  return t.evaluate()
    .setTitle(APP_SHORT + ' · 循人中学联课活动处')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** 在 HTML 模板里用 <?!= include_('Theme') ?> 嵌入其它文件。只接受固定的几个名字。名字以 _ 结尾：网页的 google.script.run 叫不到。 */
function include_(name) {
  if (!/^(Theme|Js[A-Za-z]+)$/.test(String(name))) throw new Error('include_：不接受的文件名 ' + name);
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}
