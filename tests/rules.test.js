'use strict';
// 规矩检查（起始包 claude-rules/templates/apps-script 的 tests/run_tests.js 第 1 节，lang-apps-script.md）。
// 每个 Apps Script 项目都留着；例外要写在这里，也写进 CLAUDE.md「本项目例外」。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { gsFiles, read, SRC } = require('./load');

const THEME = 'Theme.html';   // 颜色变量和深色模式都在这个文件
const htmlFiles = fs.readdirSync(SRC).filter((f) => f.endsWith('.html'));

/**
 * 网页叫得到、但不是靠 ctx_() / adminCtx_() 检查身份的函数（各有自己的检查）：
 *  - doGet：网页入口，里面调用 ctx_() 决定显示哪一页
 *  - onOpen：打开试算表时加选单，不碰资料
 *  - setup：第一行检查「是不是部署者本人」
 *  - cleanupTempUploads：触发器叫的（不能改名）；检查触发器 ID / 部署者，否则 adminCtx_()
 */
const PUBLIC_OK = ['doGet', 'onOpen', 'setup', 'cleanupTempUploads'];

test('规矩：网页叫得到的函数（名字不以 _ 结尾）头 3 行都检查身份', () => {
  const bad = [];
  gsFiles().forEach((f) => {
    for (const m of read(f).matchAll(/^function\s+([A-Za-z0-9_]+)\s*\([^)]*\)\s*\{([^\n]*\n){0,4}/gm)) {
      const name = m[1];
      if (name.endsWith('_') || PUBLIC_OK.includes(name)) continue;
      if (!/\b(ctx_|adminCtx_)\(/.test(m[0])) bad.push(f + ' ' + name);
    }
  });
  assert.deepEqual(bad, []);
});

test('规矩：.gs 和 .html 没有同名', () => {
  const same = htmlFiles.filter((h) => gsFiles().includes(h.replace(/\.html$/, '.gs')));
  assert.deepEqual(same, []);
});

test('规矩：clasp 根目录里没有 push.js、测试、工具（clasp 会全部上传）', () => {
  const extra = fs.readdirSync(SRC).filter((f) => /push\.js|test|\.js$|\.md$/i.test(f));
  assert.deepEqual(extra, []);
});

test('外观：深色模式三段都有', () => {
  const th = read(THEME);
  assert.match(th, /prefers-color-scheme: dark/);
  assert.match(th, /:root:not\(\[data-theme="light"\]\)/);
  assert.match(th, /:root\[data-theme="dark"\]/);
});

test('外观：用规范的颜色变量名字（70-web-ui.md）', () => {
  const th = read(THEME);
  const need = ['--bg', '--surface', '--surface-2', '--line', '--text', '--text-2', '--muted', '--accent', '--accent-soft',
    '--accent-ink', '--good', '--warn', '--bad', '--good-soft', '--warn-soft', '--bad-soft', '--radius', '--shadow', '--font', '--mono'];
  assert.deepEqual(need.filter((v) => !th.includes(v + ':')), []);
});

test('外观：颜色只写在主题文件的变量里，组件里不写死', () => {
  // 例外：JsPhoto 把透明的截图转 JPEG 时，画布底色要真的白色（是照片内容，不是界面颜色）
  const allowed = { 'JsPhoto.html': ['#ffffff'] };
  const hard = htmlFiles.filter((f) => f !== THEME).map((f) => {
    const found = (read(f).match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) || []).filter((c) => !(allowed[f] || []).includes(c));
    return [f, found];
  }).filter((x) => x[1].length);
  assert.deepEqual(hard, []);
  // 主题文件里，变量区块以外也不写死颜色
  const th = read(THEME).replace(/:root[^{]*\{[^}]*\}/g, '');
  assert.deepEqual(th.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) || [], []);
});

test('外观：网页不连外网；唯一例外是 HEIC 照片才按需载入的 heic2any（维护者定 2026-12-14）', () => {
  htmlFiles.forEach((f) => {
    const s = read(f);
    assert.ok(!/<(script|link|img)[^>]+(src|href)="https?:/.test(s), f + ' 直接载入外网资源');
    assert.ok(!/fonts\.googleapis|fonts\.gstatic/.test(s), f + ' 用了 Google Fonts');
  });
  const cdn = htmlFiles.flatMap((f) => (read(f).match(/https:\/\/cdn\.[^'"\s]+/g) || []).map((u) => f + ' ' + u));
  assert.deepEqual(cdn, ['JsPhoto.html https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js']);
});

test('储存：写入都在 withLock_ 里，而且 withLock_ 会 SpreadsheetApp.flush()', () => {
  const db = read('Db.gs');
  const body = db.slice(db.indexOf('function withLock_('), db.indexOf('/* ---------- 时间'));
  assert.match(body, /SpreadsheetApp\.flush\(\)/);
});

test('文档：README 开头的版本行 = 当前版本', () => {
  const ver = /var APP_VERSION = '([^']+)'/.exec(read('Config.gs'))[1];
  const readme = fs.readFileSync(require('path').join(__dirname, '..', 'README.md'), 'utf8');
  assert.equal((/系统版本：\*\*([^*]+)\*\*/.exec(readme) || [])[1], ver);
});
