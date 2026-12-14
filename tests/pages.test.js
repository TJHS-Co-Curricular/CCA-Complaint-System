'use strict';
// 网页模板：照 Apps Script 的方式组装页面（include_ 嵌入样式和 JS、<?= ?> 填值），检查组装得起来、程序语法对。
// 也给 tests/preview.js 用：产生可以直接用浏览器打开的预览页。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { SRC } = require('./load');

const VARS = { appTitle: '循人中学联课活动处 · 班级/学会投诉记录系统', appVersion: '9.9.9', year: 2026, message: '没有权限。', appUrl: 'https://script.google.com/a/macros/school.test/s/TEST/exec' };

function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

/** 组装一页：include_('X') 换成 X.html 的内容；<?= ?> 转义后填入；<?!= ?> 原样填入 */
function render(file, vars) {
  vars = Object.assign({}, VARS, vars || {});
  let src = fs.readFileSync(path.join(SRC, file), 'utf8');
  src = src.replace(/<\?!=\s*include_\('(\w+)'\)\s*;?\s*\?>/g, (m, n) => {
    const f = path.join(SRC, n + '.html');
    if (!fs.existsSync(f)) throw new Error(file + ' 载入的 ' + n + '.html 不存在');
    return fs.readFileSync(f, 'utf8');
  });
  if (/<\?(?!=)/.test(src.replace(/<\?=|<\?!=/g, ''))) throw new Error(file + ' 有不支持的模板写法');
  return src.replace(/<\?(!?)=\s*([\s\S]*?)\s*\?>/g, (m, raw, expr) => {
    const v = new Function(...Object.keys(vars), 'return (' + expr + ');')(...Object.values(vars));
    return raw ? String(v) : esc(v);
  });
}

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

module.exports = { render, VARS };
