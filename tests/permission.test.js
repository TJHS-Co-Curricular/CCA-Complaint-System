'use strict';
// 权限：每个给网页调用的后端函数都要自己检查，不能只靠前端隐藏按钮。
// 用假的 Session / PropertiesService，三种身份：被挡的学生账号、普通老师、拿不到邮箱的外部账号。

const test = require('node:test');
const assert = require('node:assert/strict');
const { load, publicFunctions, fakeProps, fakeSession } = require('./load');

const FAKE_APP = { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/test/exec' }) };
const NOT_API = ['doGet', 'onOpen', 'setup'];   // 不是给 google.script.run 用的（各自另外测）
const api = publicFunctions().map((f) => f.name).filter((n) => NOT_API.indexOf(n) < 0);

function env(email) {
  const props = fakeProps({});   // 没有 SPREADSHEET_ID：管理员名单读不到，只剩 BOOTSTRAP_ADMIN
  return load({
    Session: fakeSession(email),
    PropertiesService: props,
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    SpreadsheetApp: { openById() { throw new Error('测试环境没有 Sheet'); }, flush() {} },
    CacheService: { getScriptCache: () => ({ get: () => null, put() {} }) }
  });
}

test('至少找到 15 个给网页调用的函数', () => {
  assert.ok(api.length >= 15, api.join(','));
});

test('被 BLOCKED_EMAIL_REGEX 挡住的账号：所有后端函数都拒绝（维护者定 2026-12-14）', () => {
  const { get } = env('a123456@school.test');
  api.forEach((name) => {
    assert.throws(() => get(name)(), /本系统仅供教师使用/, name + ' 没有挡住学生账号');
  });
});

test('拿不到邮箱（非学校账号）：所有后端函数都拒绝', () => {
  const { get } = env('');
  api.forEach((name) => {
    assert.throws(() => get(name)(), /请先用学校 Google 账号登入/, name);
  });
});

// lang-apps-script 第 2 节（维护者定 2026-12-18）：不叫人去名单登记，只说「只有管理员能用」
test('普通老师：所有管理员函数都回「这个页面 / 动作只有管理员能用」', () => {
  const { get } = env('teacher01@school.test');
  const adminFns = api.filter((n) => n.startsWith('admin')).concat(['cleanupTempUploads']);
  assert.ok(adminFns.length >= 15);
  adminFns.forEach((name) => {
    assert.throws(() => get(name)('TS2026-001', 'x', 'y'), /只有管理员能用/, name + ' 没有检查管理员');
  });
});

test('setup() 只有部署者可以执行', () => {
  const { get } = env('teacher01@school.test');
  assert.throws(() => get('setup')(), /只有部署者/);
});

test('doGet：被挡的账号只看到「本系统仅供教师使用」；非管理员打开 admin 只看到「只有管理员能用」', () => {
  function run(email, page) {
    let file = null, msg = null;
    const out = { setTitle() { return out; }, addMetaTag() { return out; } };
    const { get } = load({
      Session: fakeSession(email),
      PropertiesService: fakeProps({}),
      SpreadsheetApp: { openById() { throw new Error('无'); } },
      ScriptApp: FAKE_APP,
      HtmlService: {
        createTemplateFromFile(f) { file = f; const t = { evaluate() { msg = t.message; return out; } }; return t; }
      }
    });
    get('doGet')({ parameter: page ? { page } : {} });
    return { file, msg };
  }
  assert.deepEqual(run('a123456@school.test', ''), { file: 'PageNoAccess', msg: '本系统仅供教师使用。' });
  assert.deepEqual(run('a123456@school.test', 'admin'), { file: 'PageNoAccess', msg: '本系统仅供教师使用。' });
  assert.deepEqual(run('teacher01@school.test', 'admin'), { file: 'PageNoAccess', msg: '这个页面 / 动作只有管理员能用。' });
  assert.equal(run('teacher01@school.test', '').file, 'PageTeacher');
});

test('BOOTSTRAP_ADMIN 可以进管理页面', () => {
  let file = null;
  const out = { setTitle() { return out; }, addMetaTag() { return out; } };
  const { get } = load({
    Session: fakeSession('boss@school.test'),
    PropertiesService: fakeProps({ BOOTSTRAP_ADMIN: 'Boss@School.test' }),
    SpreadsheetApp: { openById() { throw new Error('无'); } },
    ScriptApp: FAKE_APP,
    HtmlService: { createTemplateFromFile(f) { file = f; return { evaluate: () => out }; } }
  });
  get('doGet')({ parameter: { page: 'admin' } });
  assert.equal(file, 'PageAdmin');
});
