'use strict';
// 载入中遮罩（维护者定 2026-12-31）：等后端时整页盖住、「载入中…」居中、按不到别的按钮。Busy.html 和 claude-rules 范本一样。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

test('载入中遮罩：每个网页都盖得住，送出就挡、全部回来才拿掉、quiet 不挡', () => {
  let pass = 0, fail = 0; const fails = [];
  const BDIR = path.join(__dirname, '..', 'apps-script');
  const bread = f => fs.readFileSync(path.join(BDIR, f), 'utf8');
  const bok = (name, cond, info) => { if (cond) pass++; else { fail++; fails.push(name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 300) : '')); } };
  const busy = bread('Busy.html');
  const pages = fs.readdirSync(BDIR).filter(f => f.endsWith('.html') && /<!DOCTYPE html>/i.test(bread(f)) && !/* 没人操作的电视看板 */['TVBoard.html'].includes(f));
  bok('载入中遮罩：每个网页都 include_(\'Busy\')', pages.length > 0 && pages.every(f => /include_\('Busy'\)/.test(bread(f))), pages.filter(f => !/include_\('Busy'\)/.test(bread(f))));
  bok('载入中遮罩：整页盖住，「载入中…」上下左右居中', /#busyMask \{ position: fixed; inset: 0;[^}]*align-items: center; justify-content: center;/.test(busy) && busy.includes('载入中…'));
  bok('载入中遮罩：键盘也挡（Tab / Enter 按不到下面的按钮）', /addEventListener\('keydown', stopKey, true\)/.test(busy));
  // 用假的 google.script.run 跑一次：送出就挡，回来（成功或失败）才拿掉；几个同时在等，全部回来才拿掉；quiet 不挡
  const timers = [], calls = [];
  const mkEl = () => { const c = new Set(); return { classList: { add: (...a) => a.forEach(x => c.add(x)), remove: (...a) => a.forEach(x => c.delete(x)), contains: x => c.has(x) }, setAttribute() {}, innerHTML: '' }; };
  let maskEl = null;
  const runner = st => new Proxy({}, { get: (_, k) => k === 'withSuccessHandler' ? f => runner(Object.assign({}, st, { ok: f })) : k === 'withFailureHandler' ? f => runner(Object.assign({}, st, { bad: f })) : k === 'withUserObject' ? u => runner(Object.assign({}, st, { u })) : typeof k === 'string' ? (...a) => { calls.push(Object.assign({ fn: k, args: a }, st)); } : undefined });
  const bctx = { Proxy, google: { script: { run: runner({}) } }, getComputedStyle: () => ({ display: 'none' }),
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimeout: id => { if (timers[id - 1]) timers[id - 1].f = () => {}; },
    document: { body: { appendChild: el => { maskEl = el; } }, documentElement: {}, activeElement: null, addEventListener() {}, querySelectorAll: () => [], contains: () => false, createElement: mkEl } };
  bctx.window = bctx;
  vm.createContext(bctx);
  vm.runInContext(/<script>([\s\S]*)<\/script>/.exec(busy)[1], bctx);
  const tick = () => { for (const t of timers.splice(0)) if (t.ms <= 1000) t.f(); };
  const on = () => !!maskEl && maskEl.classList.contains('on'), shown = () => !!maskEl && maskEl.classList.contains('show');
  const got = [];
  bctx.google.script.run.withSuccessHandler((v, u) => got.push(v + '/' + u)).withUserObject(7).apiA(1);
  tick();
  bok('载入中遮罩：送出就盖住、显示「载入中…」', on() && shown() && calls.length === 1 && calls[0].args[0] === 1);
  bctx.google.script.run.withFailureHandler(e => got.push('错:' + e)).apiB();
  calls[0].ok('好', calls[0].u); tick();
  bok('载入中遮罩：还有一个没回来，继续挡', on() && got[0] === '好/7');
  calls[1].bad('x'); tick();
  bok('载入中遮罩：全部回来（含失败）才拿掉，原本的回调照常', !on() && got[1] === '错:x');
  bctx.Busy.quiet(() => bctx.google.script.run.apiC()); tick();
  bok('载入中遮罩：Busy.quiet（背景刷新）不挡', !on() && calls.length === 3);
  // ===== 顶栏右边显示现在的账号（维护者定 2027-01-01）：共用文件 Account.html，和 claude-rules 范本一样 =====
  {
    const ACC_SKIP = [];   // 公开页、对话框、电视看板不显示
    const acc = bread('Account.html');
    const apages = fs.readdirSync(BDIR).filter(f => f.endsWith('.html') && /<!DOCTYPE html>/i.test(bread(f)) && !ACC_SKIP.includes(f));
    bok('显示账号：每个网页都 include_(\'Account\')', apages.length > 0 && apages.every(f => /include_\('Account'\)/.test(bread(f))), apages.filter(f => !/include_\('Account'\)/.test(bread(f))));
    bok('显示账号：没有权限的说明页写明现在的账号和怎么办', /data-account-help/.test(bread('PageNoAccess.html')));
    const run = (bar, title) => {
      const node = at => ({ getAttribute: k => at[k] || null, textContent: '' });
      const actx = { document: { body: node({}), addEventListener() {}, querySelector: s => s === '.appbar' ? node(bar) : s === 'footer #who' ? node({ title }) : null }, addEventListener() {}, setTimeout() {}, encodeURIComponent };
      actx.window = actx;
      vm.createContext(actx);
      vm.runInContext(/<script>([\s\S]*)<\/script>/.exec(acc)[1], actx);
      return actx.Account;
    };
    const a1 = run({ 'data-me': '测试老师(t1@test.tjhs)', 'data-app-url': 'https://script.google.com/macros/s/ABC/exec?page=x' }, '角色：管理员'), i1 = a1.info();
    bok('显示账号：分得出姓名、电邮、角色', i1.name === '测试老师' && i1.mail === 't1@test.tjhs' && i1.role === '管理员' && !i1.guest, i1);
    const back = decodeURIComponent(decodeURIComponent(a1.switchUrl()));
    bok('显示账号：换账号 = 先登出 → Google 登入 → 回到学校专用网址', back === 'https://accounts.google.com/Logout?continue=https://accounts.google.com/ServiceLogin?continue=https://script.google.com/a/macros/test.tjhs/s/ABC/exec?page=x', back);
    bok('显示账号：不是 Apps Script 的网址不带过去', run({ 'data-me': 't1@test.tjhs', 'data-app-url': 'https://example.com/exec' }).switchUrl() === '');
    const g = run({ 'data-guest': '只能查看' }).info();
    bok('显示账号：没登入显示「没登入」，没写 data-guest 的公开页不显示', g.guest === '只能查看' && g.name === '' && !run({}).info().guest);
  }
  assert.deepEqual(fails, []);
  assert.ok(pass >= 7);
});
