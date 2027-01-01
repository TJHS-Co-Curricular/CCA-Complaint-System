'use strict';
// 网页模板：组装三个页面（tests/render.js），检查载入的文件都在、程序语法对、页脚和主题按钮照规范。

const test = require('node:test');
const assert = require('node:assert/strict');
const { render } = require('./render');

const PAGES = ['PageTeacher.html', 'PageAdmin.html', 'PageNoAccess.html'];

test('三个页面都组装得起来，载入的文件都存在', () => {
  PAGES.forEach((p) => assert.ok(render(p).length > 500, p));
});

test('页面里的程序语法都对', () => {
  PAGES.forEach((p) => {
    const js = [...render(p).matchAll(/<script>([\s\S]*?)<\/script>/g)].map((x) => x[1]).join('\n;\n');
    assert.doesNotThrow(() => new Function(js), p);
  });
});

test('外观：页脚「© 年份 循人中学 · 程序名 · v版本号」；老师页、管理页右上角有主题切换（自动 / 亮 / 暗）', () => {
  PAGES.forEach((p) => assert.match(render(p), /© 2026 循人中学 · 班级\/学会投诉记录系统 · v9\.9\.9/, p));
  ['PageTeacher.html', 'PageAdmin.html'].forEach((p) => assert.match(render(p), /id="themeBtn"[^>]*>🌓 自动</, p));
});

test('老师页：提交时显示详细进度（每张照片一行、保存记录一行、百分比、已用秒数）', () => {
  const h = render('PageTeacher.html');
  ['upload-steps', 'upload-pct', 'upload-text', 'upload-time', 'upload-bar'].forEach((id) => assert.match(h, new RegExp('id="' + id + '"'), id));
  assert.match(h, /function startProgress\(/);
  assert.match(h, /保存记录（发编号、照片移到正式文件夹）/);
});

// 顶部导航列：70-web-ui 第 6 节（维护者定 2026-12-17），本项目用方案甲（维护者定 2026-12-17）
test('顶部导航列：一排链接「提交投诉 · 我的投诉 · 管理」，「管理」排最后、只有管理员的网页里才有', () => {
  const links = (h) => [...h.match(/<nav class="links"[\s\S]*?<\/nav>/)[0].matchAll(/<a [^>]*>([^<]+)<\/a>/g)].map((x) => x[1]);
  const teacher = render('PageTeacher.html', { isAdmin: false });
  assert.deepEqual(links(teacher), ['提交投诉', '我的投诉']);
  assert.doesNotMatch(teacher, /page=admin/, '一般老师的网页里没有管理入口');
  const boss = render('PageTeacher.html', { isAdmin: true });
  assert.deepEqual(links(boss), ['提交投诉', '我的投诉', '管理']);
  const admin = render('PageAdmin.html', { isAdmin: true });
  assert.deepEqual(links(admin), ['提交投诉', '我的投诉', '管理'], '管理页是同一排完整的链接');
  assert.match(admin, /id="admin-link"[^>]*class="on" aria-current="page">管理</, '管理页里「管理」标为目前页');
  assert.match(admin, /href="[^"]*\?tab=mine" target="_top">我的投诉</, '点其它链接回到老师页的那一页');
  [teacher, admin].forEach((h) => {
    assert.match(h, /<header class="appbar[^"]*"[^>]*>\s*<span class="brand"><span class="seal"/, '深色底，左边印章 + 系统名');
    const bar = h.match(/<header class="appbar[\s\S]*?<\/header>/)[0];
    assert.doesNotMatch(bar, /_blank/, '同一个分页打开');
    assert.doesNotMatch(bar, /⚙/, '不用 ⚙ 小按钮');
    assert.match(bar, /<span class="acct"><span class="ver">v9\.9\.9<\/span><\/span>/, '右边只有版本（名字放页脚，维护者定 2026-12-17）');
    assert.doesNotMatch(bar, /teacher1@school\.test|测试老师甲/, '顶栏不放名字');
  });
});

// lang-apps-script 第 8 节（维护者定 2026-12-17）：每个页面的页脚「登入者：姓名(电邮)」在 © 那一行上面
test('用户名：每个页面的页脚先「登入者：姓名(电邮)」，再 ©；名字经过转义；没有邮箱就不显示', () => {
  PAGES.forEach((p) => {
    const foot = render(p).match(/<footer class="foot">[\s\S]*?<\/footer>/)[0];
    assert.match(foot, /^<footer class="foot"><span class="who">登入者：<span id="who"(?: title="角色：(?:管理员|老师)")?>测试老师甲\(teacher1@school\.test\)<\/span><\/span><span class="copy">© 2026 /, p);
    assert.doesNotMatch(render(p, { me: '' }).match(/<footer[\s\S]*?<\/footer>/)[0], /登入者/, p + ' 没有邮箱不显示');
    assert.match(render(p, { me: '<b>x</b>(a@b.c)' }), /登入者：<span id="who"[^>]*>&lt;b&gt;x&lt;\/b&gt;\(a@b\.c\)</, p + ' 转义');
  });
});

test('网址 ?tab=：认得的分页才用，否则用第一个', () => {
  const pageTab = require('./load').load({}).get('pageTab_');
  assert.equal(pageTab('teacher', 'mine'), 'mine');
  assert.equal(pageTab('teacher', 'logs'), 'submit');
  assert.equal(pageTab('admin', 'stats'), 'stats');
  assert.equal(pageTab('admin', '<x>'), 'list');
  assert.equal(pageTab('noaccess', 'mine'), '');
});
