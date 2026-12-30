'use strict';
// 结构测试：版本号唯一来源、文件开头注明用途、Drive 权限不发通知信、部署设置、上传不加 capture。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { gsFiles, read, publicFunctions, SRC } = require('./load');

const ROOT = path.join(__dirname, '..');
const allSrc = fs.readdirSync(SRC).filter((f) => /\.(gs|html)$/.test(f));

test('版本号只有一个来源（Config.gs），CHANGELOG 第一条 = 当前版本', () => {
  const m = /var APP_VERSION = '(\d+\.\d+\.\d+)';/.exec(read('Config.gs'));
  assert.ok(m, 'Config.gs 要有 APP_VERSION');
  allSrc.filter((f) => f !== 'Config.gs').forEach((f) => {
    assert.ok(!/APP_VERSION\s*=/.test(read(f)), f + ' 不能另外定义版本号');
    assert.ok(!/v\d+\.\d+\.\d+/.test(read(f)), f + ' 不能写死版本号');
  });
  const log = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
  const first = /^## (\d+\.\d+\.\d+)/m.exec(log);
  assert.equal(first && first[1], m[1]);
});

// lang-apps-script 第 4 节（维护者定 2026-12-17）：版本标题「## 1.7.0（2026-12-18）」，不分「### 新增 / 改变」。1.6.0 以前的旧记录不改
test('CHANGELOG：1.6.0 以后每个版本标题都是「## 版本（日期）」，下面没有「### 分类」', () => {
  const log = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n');
  const newer = (v) => { const [a, b, c] = v.split('.').map(Number); return a * 1e6 + b * 1e3 + c > 1006000; };
  log.split(/\n(?=## \d)/).slice(1).forEach((part) => {
    const v = /^## (\d+\.\d+\.\d+)/.exec(part)[1];
    if (!newer(v)) return;
    assert.match(part, /^## \d+\.\d+\.\d+（\d{4}-\d{2}-\d{2}）\n/, v + ' 的标题格式');
    assert.doesNotMatch(part, /^###/m, v + ' 下面不分类');
  });
});

test('每个源代码文件开头注明用途', () => {
  allSrc.forEach((f) => {
    const s = read(f);
    const ok = f.endsWith('.gs') ? s.startsWith('/**\n * ' + f + ' — ') : /^(<!DOCTYPE html>\n)?<!-- \S+\.html — /.test(s);
    assert.ok(ok, f + ' 开头要写「文件名 — 用途」');
  });
});

test('Drive 查看者权限：不用 DriveApp 的 addViewer / addEditor（会发通知信），一律 sendNotificationEmail: false（维护者定 2026-12-14）', () => {
  allSrc.forEach((f) => {
    const s = read(f);
    assert.ok(!/\.(addViewers?|addEditors?|addCommenters?)\s*\(/.test(s), f + ' 用了会发通知信的 DriveApp 函数');
    let i = -1;
    while ((i = s.indexOf('Drive.Permissions.create(', i + 1)) >= 0) {
      assert.ok(/sendNotificationEmail:\s*false/.test(s.slice(i, i + 300)), f + ' 的 Drive.Permissions.create 要设 sendNotificationEmail: false');
    }
  });
  assert.ok(read('DriveAccess.gs').includes('Drive.Permissions.create('));
});

test('appsscript.json：Drive v3 高级服务、执行身份 = 部署者、访问 = 网域、马来西亚时区', () => {
  const j = JSON.parse(read('appsscript.json'));
  assert.equal(j.timeZone, 'Asia/Kuala_Lumpur');
  assert.equal(j.runtimeVersion, 'V8');
  assert.deepEqual(j.webapp, { executeAs: 'USER_DEPLOYING', access: 'DOMAIN' });
  assert.ok(j.dependencies.enabledAdvancedServices.some((s) => s.userSymbol === 'Drive' && s.version === 'v3'));
  // 学校通讯录带出姓名（维护者定 2026-12-17）：People 进阶服务 + 只读通讯录权限
  assert.ok(j.dependencies.enabledAdvancedServices.some((s) => s.userSymbol === 'People' && s.serviceId === 'peopleapi'));
  assert.ok(j.oauthScopes.includes('https://www.googleapis.com/auth/directory.readonly'));
});

test('每个给网页调用的函数，一开始就检查权限（ctx_ 或 adminCtx_）', () => {
  const skip = ['doGet', 'onOpen', 'setup'];
  publicFunctions().filter((f) => skip.indexOf(f.name) < 0).forEach((f) => {
    const s = read(f.file);
    const start = s.indexOf('function ' + f.name + '(');
    const head = s.slice(start, start + 400).split('\n').slice(1, 5).join('\n');
    assert.ok(/\b(ctx_|adminCtx_)\(/.test(head), f.name + '（' + f.file + '）开头没有检查权限');
  });
});

test('上传照片：accept="image/*" multiple，不加 capture', () => {
  const s = read('PageTeacher.html');
  assert.ok(/<input type="file"[^>]*accept="image\/\*"[^>]*multiple/.test(s));
  assert.ok(!/capture/.test(s));
});

test('页面之间的链接用完整网址（相对网址在 Google 内框里会变成空白页）', () => {
  ['PageTeacher.html', 'PageAdmin.html'].forEach((f) => {
    const s = read(f);
    assert.ok(!/href="\?/.test(s), f + ' 有相对网址的链接');
    assert.ok(s.includes('href="<?= appUrl ?>'), f + ' 要用 appUrl');
  });
  assert.ok(read('Main.gs').includes('t.appUrl = ScriptApp.getService().getUrl();'));
});

test('.gitignore 排除 .clasp.json 和个人资料文件夹', () => {
  const g = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  ['.clasp.json', 'Result/', 'data/', 'output/'].forEach((x) => assert.ok(g.split(/\r?\n/).indexOf(x) >= 0, x));
});

test('CLAUDE.md 和测试清单都写了 4 项补充规则（维护者定 2026-12-14）', () => {
  const docs = [fs.readFileSync(path.join(ROOT, 'CLAUDE.md'), 'utf8'), fs.readFileSync(path.join(ROOT, 'docs', 'test-checklist.md'), 'utf8')];
  docs.forEach((d, i) => {
    ['token', 'BLOCKED_EMAIL_REGEX', '公式注入', 'sendNotificationEmail'].forEach((k) => {
      assert.ok(d.includes(k), (i ? '测试清单' : 'CLAUDE.md') + ' 缺少：' + k);
    });
  });
});

test('.gs 文件里没有直接拼 HTML 给网页（页面只用 HtmlService 模板）', () => {
  gsFiles().forEach((f) => assert.ok(!/HtmlService\.createHtmlOutput\(/.test(read(f)), f));
});
