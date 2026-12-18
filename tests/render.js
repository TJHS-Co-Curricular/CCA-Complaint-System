'use strict';
// render.js —— 照 Apps Script 的方式组装页面（include_ 嵌入样式和 JS、<?= ?> 转义后填值、<?!= ?> 原样填、<? ?> 执行程序，例：<? if (isAdmin) { ?>）。
// tests/pages.test.js 和 tests/preview.js 共用。

const fs = require('fs');
const path = require('path');
const { SRC } = require('./load');

const VARS = { appName: '班级/学会投诉记录系统', appVersion: '9.9.9', year: 2026, message: '这个页面 / 动作只有管理员能用。', appUrl: 'https://script.google.com/a/macros/school.test/s/TEST/exec',
  me: '测试老师甲(teacher1@school.test)', isAdmin: false, tab: '', openId: '' };

function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

/** 组装一页：include_('X') 换成 X.html 的内容；<?= ?> 转义后填入；<?!= ?> 原样填入；<? ?> 当程序执行 */
function render(file, vars) {
  vars = Object.assign({}, VARS, vars || {});
  let src = fs.readFileSync(path.join(SRC, file), 'utf8');
  src = src.replace(/<\?!=\s*include_\('(\w+)'\)\s*;?\s*\?>/g, (m, n) => {
    const f = path.join(SRC, n + '.html');
    if (!fs.existsSync(f)) throw new Error(file + ' 载入的 ' + n + '.html 不存在');
    return fs.readFileSync(f, 'utf8');
  });
  // 和 Apps Script 一样：整页编成一个函数，文字原样输出，<?= ?> / <?!= ?> 输出值，<? ?> 是程序
  let code = 'const __o = [];\n', last = 0;
  const re = /<\?(!?=)?([\s\S]*?)\?>/g;
  let m;
  while ((m = re.exec(src))) {
    code += '__o.push(' + JSON.stringify(src.slice(last, m.index)) + ');\n';
    if (m[1] === '=') code += '__o.push(__esc(' + m[2].trim() + '));\n';
    else if (m[1] === '!=') code += '__o.push(String(' + m[2].trim() + '));\n';
    else code += m[2] + '\n';
    last = re.lastIndex;
  }
  code += '__o.push(' + JSON.stringify(src.slice(last)) + ');\nreturn __o.join("");';
  return new Function('__esc', ...Object.keys(vars), code)(esc, ...Object.values(vars));
}

module.exports = { render, VARS };
