'use strict';
// 暂存上传的「上传批次 token」：定稿时必须属于当前使用者和同一批次；清理按记录的时间判断（维护者定 2026-12-14）。

const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load');

const { get } = load();
const make = get('makeTempDescriptor_');
const check = get('checkTempDescriptor_');
const expired = get('isTempExpired_');

const TOKEN_A = 'a'.repeat(32);
const TOKEN_B = 'b'.repeat(32);
const NOW = Date.UTC(2026, 11, 14, 8, 0, 0);

test('同一个使用者、同一个 token、同一种 → 通过', () => {
  const d = make('Teacher01@school.test', TOKEN_A, 'photo', 1, NOW);
  assert.equal(check(d, 'teacher01@school.test', TOKEN_A, 'photo'), null);
});

test('别人上传的 → 拒绝', () => {
  const d = make('teacher01@school.test', TOKEN_A, 'photo', 1, NOW);
  assert.match(check(d, 'teacher02@school.test', TOKEN_A, 'photo'), /不是你上传的/);
});

test('别的批次 → 拒绝', () => {
  const d = make('teacher01@school.test', TOKEN_A, 'photo', 1, NOW);
  assert.match(check(d, 'teacher01@school.test', TOKEN_B, 'photo'), /不属于这一次提交/);
});

test('缩图冒充原图 → 拒绝', () => {
  const d = make('teacher01@school.test', TOKEN_A, 'thumb', 1, NOW);
  assert.match(check(d, 'teacher01@school.test', TOKEN_A, 'photo'), /种类不对/);
});

test('没有记录或记录被改坏 → 拒绝', () => {
  assert.match(check('', 'teacher01@school.test', TOKEN_A, 'photo'), /不是本系统/);
  assert.match(check('{"app":"cca-complaint","u":"x","t":"短","k":"photo","at":1}', 'x', '短', 'photo'), /不是本系统/);
  assert.match(check('TS2026-001', 'teacher01@school.test', TOKEN_A, 'photo'), /不是本系统/);   // 已定稿的文件
});

test('token 格式：32 位小写十六进制', () => {
  const re = get('TOKEN_RE');
  assert.equal(re.test(TOKEN_A), true);
  assert.equal(re.test('A'.repeat(32)), false);
  assert.equal(re.test('a'.repeat(31)), false);
});

test('清理：记录的时间超过 24 小时才算过期；看不懂的记录不动', () => {
  const d = make('teacher01@school.test', TOKEN_A, 'photo', 1, NOW);
  assert.equal(expired(d, NOW + 23 * 3600e3), false);
  assert.equal(expired(d, NOW + 24 * 3600e3 + 1), true);
  assert.equal(expired('别人的文件', NOW + 999 * 3600e3), false);
});
