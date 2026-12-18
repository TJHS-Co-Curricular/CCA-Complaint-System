'use strict';
// 纯函数测试：编号、撤回期限、文字检查、设置、批量贴上、写进 Sheet 前的保护。只用合成资料。

const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load');

const { get } = load();
const plain = (x) => JSON.parse(JSON.stringify(x));   // vm 里产生的对象换成本地对象再比较

test('编号：按学年连号，3 位补零（需求 2026-12-14）', () => {
  const f = get('formatId_');
  assert.equal(f('TS', 2026, 1), 'TS2026-001');
  assert.equal(f('TS', 2026, 42), 'TS2026-042');
  assert.equal(f('TS', 2027, 1000), 'TS2027-1000');
});

test('编号：下一个 = max(计数器, 表里最大) + 1', () => {
  const n = get('nextSeq_');
  assert.equal(n(null, []), 1);
  assert.equal(n('5', ['TS2026-003']), 6);
  assert.equal(n('2', ['TS2026-003', 'XX2026-010']), 11);   // 改过前缀也继续连号
  assert.equal(get('parseIdSeq_')('TS2026-007'), 7);
});

test('撤回：有效 + 在期限内才可以；WITHDRAW_DAYS = 0 不能撤回', () => {
  const can = get('canWithdraw_');
  const DAY = 86400000, t0 = Date.UTC(2026, 0, 1);
  assert.equal(can(t0, t0 + 3 * DAY - 1, 3, '有效'), true);
  assert.equal(can(t0, t0 + 3 * DAY, 3, '有效'), true);
  assert.equal(can(t0, t0 + 3 * DAY + 1, 3, '有效'), false);
  assert.equal(can(t0, t0 + 1000, 0, '有效'), false);
  assert.equal(can(t0, t0 + 1000, 3, '已作废'), false);
  assert.equal(can(t0, t0 + 1000, 3, '已撤回'), false);
});

test('文字检查：必填、长度上限、去掉控制字符', () => {
  const c = get('cleanText_');
  assert.equal(c('  测试甲 \r\n第二行 ', 50, '姓名', true), '测试甲 \n第二行');
  assert.throws(() => c('   ', 50, '姓名', true), /姓名不能空白/);
  assert.throws(() => c('x'.repeat(51), 50, '姓名', true), /太长/);
  assert.equal(c('a\u0000b', 10, 'x', false), 'ab');
});

test('BLOCKED_EMAIL_REGEX：默认 ^a\\d+@ 挡学生账号，不分大小写（维护者定 2026-12-14）', () => {
  const b = get('isBlockedEmail_');
  const def = '^a\\d+@';
  assert.equal(b('a123456@school.test', def), true);
  assert.equal(b('A123456@school.test', def), true);
  assert.equal(b('teacher01@school.test', def), false);
  assert.equal(b('ab12@school.test', def), false);
  assert.equal(b('a123456@school.test', ''), false);              // 留空 = 不挡
  assert.equal(b('a123456@school.test', '([', def), true);         // 写错时退回默认值
  assert.throws(() => get('compileBlockedRegex_')('(['), /写法不对/);
});

test('设置：缺的、写错的用默认值并提示', () => {
  const n = get('normalizeSettings_');
  const r = n({});
  assert.equal(r.values.MAX_PHOTOS, 3);
  assert.equal(r.values.MIN_PHOTOS, 1);
  assert.equal(r.values.WITHDRAW_DAYS, 3);
  assert.equal(r.values.SUBMISSION_OPEN, true);
  assert.equal(r.values.ID_PREFIX, 'TS');
  assert.equal(r.values.BLOCKED_EMAIL_REGEX, '^a\\d+@');
  assert.equal(r.warnings.length, 0);
  const bad = n({ MAX_PHOTOS: 'abc', SUBMISSION_OPEN: '也许', BLOCKED_EMAIL_REGEX: '' });
  assert.equal(bad.values.MAX_PHOTOS, 3);
  assert.equal(bad.values.SUBMISSION_OPEN, true);
  assert.equal(bad.values.BLOCKED_EMAIL_REGEX, '');                // 空白是合法的
  assert.equal(bad.warnings.length, 2);
  assert.equal(n({ SUBMISSION_OPEN: '否' }).values.SUBMISSION_OPEN, false);
  assert.equal(n({ MIN_PHOTOS: '5', MAX_PHOTOS: '2' }).values.MIN_PHOTOS, 2);
});

test('设置页送来的值：全部检查，有错就列出', () => {
  const v = get('validateSettingsInput_');
  const ok = v({
    ROOT_FOLDER_ID: '1AbcDEF_ghijk-LMNOP', SPREADSHEET_ID: '1xyzXYZ_0123456789', MAX_PHOTOS: '3', MIN_PHOTOS: '1',
    WITHDRAW_DAYS: '0', SUBMISSION_OPEN: 'no', ID_PREFIX: 'ts', BLOCKED_EMAIL_REGEX: '^a\\d+@'
  });
  assert.deepEqual(plain(ok.errors), []);
  assert.equal(ok.values.ID_PREFIX, 'TS');
  assert.equal(ok.values.SUBMISSION_OPEN, 'no');
  const bad = v({ ROOT_FOLDER_ID: 'x', SPREADSHEET_ID: '1xyzXYZ_0123456789', MAX_PHOTOS: '2', MIN_PHOTOS: '3',
    WITHDRAW_DAYS: '-1', SUBMISSION_OPEN: 'maybe', ID_PREFIX: 'T1', BLOCKED_EMAIL_REGEX: '([' });
  assert.equal(bad.errors.length, 6);
});

test('批量贴上班级学会：一行「名称,类型」，中文逗号也接受', () => {
  const r = get('parseUnitBatch_')('高二理A,班级\n华乐团，学会\n\n只有名称\n测试,社团\n高二理a,班级');
  assert.deepEqual(plain(r.items.map((x) => x.name)), ['高二理A', '华乐团']);
  assert.deepEqual(plain(r.errors.map((e) => e.line)), [4, 5, 6]);
});

test('批量贴上教师：被挡的账号不能加进教师表（维护者定 2026-12-14）', () => {
  const r = get('parseTeacherBatch_')('Teacher01@school.test,测试甲\na123456@school.test,测试乙\nbad-email,测试丙\nteacher01@school.test,重复', '^a\\d+@');
  assert.deepEqual(plain(r.items), [{ email: 'teacher01@school.test', name: '测试甲', line: 1, text: 'Teacher01@school.test,测试甲' }]);
  assert.equal(r.errors.length, 3);
  assert.match(r.errors[0].reason, /BLOCKED_EMAIL_REGEX/);
});

test('批量贴上教师：可以只写邮箱（姓名从通讯录取，维护者定 2026-12-18）', () => {
  const r = get('parseTeacherBatch_')('teacher05@school.test\nteacher06@school.test,测试己', '^a\\d+@');
  assert.deepEqual(plain(r.items).map((x) => [x.email, x.name]), [['teacher05@school.test', ''], ['teacher06@school.test', '测试己']]);
  assert.equal(r.errors.length, 0);
});

test('用户名：格式「姓名(电邮)」，半角括号、不空格；没有姓名只显示电邮；没有邮箱不显示（lang-apps-script 第 8 节）', () => {
  const f = get('userLabelFrom_');
  assert.equal(f('测试老师甲', 'Teacher01@School.test'), '测试老师甲(teacher01@school.test)');
  assert.equal(f('', 'teacher01@school.test'), 'teacher01@school.test');
  assert.equal(f('测试老师甲', ''), '');
});

test('写进 Sheet 的文字一律加 \' （防公式、防自动转日期）', () => {
  const s = get('sheetSafe_');
  assert.equal(s('=HYPERLINK("x")'), '\'=HYPERLINK("x")');
  assert.equal(s('2-1'), "'2-1");
  assert.equal(s(''), '');
  assert.equal(s(3), 3);
});

test('永久删除：要再打一次编号确认（维护者定 2026-12-14）', () => {
  const chk = get('checkDeleteConfirm_');
  assert.equal(chk('TS2026-001', 'TS2026-001'), null);
  assert.equal(chk('TS2026-001', ' ts2026-001 '), null);
  assert.match(chk('TS2026-001', 'TS2026-002'), /打得不对/);
  assert.match(chk('TS2026-001', ''), /打得不对/);
  assert.match(chk('', ''), /没有指定/);
});

test('文件名：去掉 Drive 不适合的符号', () => {
  assert.equal(get('photoFileName_')('TS2026-001', '高二理A', 1), 'TS2026-001_高二理A_1.jpg');
  assert.equal(get('safeFileName_')('a/b:c'), 'a_b_c');
});

test('JPEG 检查：开头要是 FF D8 FF', () => {
  const j = get('isJpegBytes_');
  assert.equal(j([-1, -40, -1, -32]), true);   // Apps Script 的 byte 是有号数
  assert.equal(j([0x89, 0x50, 0x4e, 0x47]), false);
  assert.throws(() => get('stripJpegDataUrl_')('data:image/png;base64,AAAA'), /只接受 JPEG/);
  assert.equal(get('stripJpegDataUrl_')('data:image/jpeg;base64,AAAA'), 'AAAA');
});

test('directoryNameFrom_：只认邮箱完全一样的人，取主要名字，去掉多余空白，太长截断', () => {
  const { get } = load();
  const f = get('directoryNameFrom_');
  const resp = { people: [
    { names: [{ displayName: '别人' }], emailAddresses: [{ value: 'teacher033@school.test' }] },
    { names: [{ displayName: 'Nick', metadata: {} }, { displayName: '  Test\n  Three ', metadata: { primary: true } }], emailAddresses: [{ value: 'Teacher03@School.test' }] }
  ] };
  assert.equal(f(resp, 'teacher03@school.test'), 'Test Three');
  assert.equal(f(resp, 'nobody@school.test'), '');
  assert.equal(f({}, 'teacher03@school.test'), '');
  assert.equal(f(null, 'teacher03@school.test'), '');
  assert.equal(f({ people: [{ names: [{ givenName: '三', familyName: '测试' }], emailAddresses: [{ value: 'a@b.test' }] }] }, 'a@b.test'), '三 测试');
  assert.equal(f({ people: [{ names: [{ displayName: 'x'.repeat(80) }], emailAddresses: [{ value: 'a@b.test' }] }] }, 'a@b.test').length, 50);
});
