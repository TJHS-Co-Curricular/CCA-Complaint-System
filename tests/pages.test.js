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
