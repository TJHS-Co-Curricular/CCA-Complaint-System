'use strict';
// 储存：用假的 Sheet 和 Drive 跑完整流程（安装 → 名单 → 上传 → 定稿 → 撤回 / 作废 / 恢复 / 删除 → 统计 / 导出）。
// 只用合成资料（测试一甲、teacher01@school.test）。

const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load');
const { fakeGoogle, fakeJpegB64, DEPLOYER } = require('./fake-google');

const BOSS = 'boss@school.test';
const T1 = 'teacher01@school.test';
const T2 = 'teacher02@school.test';
const plain = (x) => JSON.parse(JSON.stringify(x));

/** 装好的系统：setup() 跑过，有两个班级学会、一位登记的老师 */
function env() {
  const g = fakeGoogle();
  const { get } = load(g.stubs);
  const as = (email, fn) => { g.setMe(email); return fn(); };
  as(DEPLOYER, () => get('setup')());
  as(BOSS, () => {
    get('adminAddUnit')('班级', '测试一甲');
    get('adminAddUnit')('学会', '测试学会甲');
    get('adminSaveTeacher')(T1, '测试老师甲');
  });
  const sheet = (n) => g.ss.getSheetByName(n);
  return { g, get, as, sheet };
}

let tokenSeq = 0;
function token() { return (++tokenSeq).toString(16).padStart(32, '0'); }

/** 老师上传 n 张照片再定稿，回传编号 */
function submit(e, email, extra) {
  const t = token();
  return e.as(email, () => {
    const photos = [1].map((seq) => plain(e.get('uploadTempPhoto')({ token: t, seq, photo: fakeJpegB64(), thumb: fakeJpegB64(10) })));
    return plain(e.get('submitComplaint')(Object.assign({ token: t, targetType: '班级', targetName: '测试一甲', content: '上课吵闹', photos }, extra || {})));
  });
}

test('setup()：建好 6 个工作表和标题，再执行一次只补不改', () => {
  const e = env();
  assert.deepEqual(e.g.ss.getSheets().map((s) => s.name), ['投诉记录', '照片', '班级学会', '教师', '管理员', '操作日志']);
  assert.equal(e.sheet('管理员').objects()[0]['邮箱'], BOSS);
  e.as(DEPLOYER, () => e.get('setup')());
  assert.equal(e.sheet('管理员').objects().length, 1);
  assert.equal(e.sheet('班级学会').objects().length, 2);
  assert.equal(e.g.triggers.length, 1, '清理暂存的触发器只装一次');
});

test('setup()：工作表全部锁住，只有部署者能改，网域不能编辑；再执行一次不会叠加保护（维护者定 2026-12-14）', () => {
  const e = env();
  e.as(DEPLOYER, () => e.get('setup')());
  e.g.ss.getSheets().forEach((sh) => {
    assert.ok(sh.prot, sh.name + ' 没有锁');
    assert.deepEqual(sh.prot.editors, [DEPLOYER], sh.name);
    assert.equal(sh.prot.domainEdit, false, sh.name);
    assert.equal(sh.getProtections().length, 1, sh.name);
  });
  // 锁住之后网页照样能写（网页以部署者身份执行）
  assert.match(submit(e, T1).id, /-001$/);
});

test('提交：发编号、照片移到正式文件夹、写记录和日志', () => {
  const e = env();
  const r = submit(e, T1);
  assert.equal(r.id, 'TS' + new Date().getFullYear() + '-001');
  const rec = e.sheet('投诉记录').objects()[0];
  assert.equal(rec['状态'], '有效');
  assert.equal(rec['投诉者姓名'], '测试老师甲');
  assert.equal(rec['对象名称'], '测试一甲');
  const ph = e.sheet('照片').objects();
  assert.equal(ph.length, 1);
  const f = e.g.drive.files[ph[0]['Drive文件ID']];
  assert.equal(f.parent.name, '测试一甲');
  assert.equal(f.getDescription(), r.id);
  assert.ok(e.sheet('操作日志').objects().some((l) => l['动作'] === '提交' && l['编号'] === r.id));
});

test('提交：同一个 token 再送一次（网络重试）不会重复建记录', () => {
  const e = env();
  const t = token();
  const r = e.as(T1, () => {
    const photos = [plain(e.get('uploadTempPhoto')({ token: t, seq: 1, photo: fakeJpegB64(), thumb: fakeJpegB64(10) }))];
    const req = { token: t, targetType: '班级', targetName: '测试一甲', content: '上课吵闹', photos };
    const a = plain(e.get('submitComplaint')(req));
    const b = plain(e.get('submitComplaint')(req));
    return [a, b];
  });
  assert.equal(r[0].id, r[1].id);
  assert.equal(r[1].repeated, true);
  assert.equal(e.sheet('投诉记录').objects().length, 1);
});

test('提交：拿别人的暂存照片定稿 → 整则拒绝，不发编号', () => {
  const e = env();
  const t = token();
  const photos = e.as(T1, () => [plain(e.get('uploadTempPhoto')({ token: t, seq: 1, photo: fakeJpegB64(), thumb: fakeJpegB64(10) }))]);
  assert.throws(() => e.as(T2, () => e.get('submitComplaint')({ token: t, targetType: '班级', targetName: '测试一甲', content: 'x', name: '测试老师乙', photos })), /不是你上传的/);
  assert.equal(e.sheet('投诉记录').objects().length, 0);
});

test('提交：移动照片途中失败 → 照片放回暂存，不建记录、不用掉编号', () => {
  const e = env();
  let n = 0;
  e.g.drive.failMove = () => ++n === 2;   // 第 2 次移动（缩图）失败
  assert.throws(() => submit(e, T1), /没有提交成功/);
  assert.equal(e.sheet('投诉记录').objects().length, 0);
  const temp = e.g.drive.root.path('_系统/暂存');
  assert.equal(Object.values(e.g.drive.files).filter((f) => f.parent === temp).length, 2);
  e.g.drive.failMove = null;
  assert.match(submit(e, T1).id, /-001$/);
});

test('名单上没有的老师：自己填姓名，记进教师表（来源 = 自填）', () => {
  const e = env();
  submit(e, T2, { name: '测试老师乙' });
  const t = e.sheet('教师').objects().find((x) => x['邮箱'] === T2);
  assert.equal(t['姓名'], '测试老师乙');
  assert.equal(t['来源'], '自填');
});

test('撤回：只改状态，照片保留；别人不能撤回', () => {
  const e = env();
  const { id } = submit(e, T1);
  assert.throws(() => e.as(T2, () => e.get('withdrawComplaint')(id)), /不是你提交的/);
  const v = plain(e.as(T1, () => e.get('withdrawComplaint')(id)));
  assert.equal(v.status, '已撤回');
  assert.equal(e.sheet('照片').objects().length, 1);
});

test('作废要原因、只有有效的能作废；恢复后回到有效', () => {
  const e = env();
  const { id } = submit(e, T1);
  assert.throws(() => e.as(BOSS, () => e.get('adminVoid')(id, '')), /不能空白/);
  assert.equal(plain(e.as(BOSS, () => e.get('adminVoid')(id, '重复提交'))).status, '已作废');
  assert.throws(() => e.as(BOSS, () => e.get('adminVoid')(id, '再一次')), /只有「有效」/);
  assert.equal(plain(e.as(BOSS, () => e.get('adminRestore')(id))).status, '有效');
  const logs = e.sheet('操作日志').objects().map((l) => l['动作']);
  assert.ok(logs.includes('作废') && logs.includes('恢复'));
});

test('写进 Sheet 的文字：= 开头不会变公式（读回来是原文）', () => {
  const e = env();
  const { id } = submit(e, T1, { content: '=1+1' });
  assert.equal(e.sheet('投诉记录').objects()[0]['投诉事项'], '=1+1');
  e.as(BOSS, () => e.get('adminSetNote')(id, '+备注'));
  assert.equal(e.sheet('投诉记录').objects()[0]['内部备注'], '+备注');
});

test('永久删除：要打对编号；删掉行、照片进回收站、日志留一笔；编号不重用', () => {
  const e = env();
  const a = submit(e, T1);
  assert.throws(() => e.as(BOSS, () => e.get('adminDeleteComplaint')(a.id, 'TS0000-000', '测试')), /确认编号/);
  const r = plain(e.as(BOSS, () => e.get('adminDeleteComplaint')(a.id, a.id, '清测试')));
  assert.equal(r.trashed, 2);
  assert.equal(e.sheet('投诉记录').objects().length, 0);
  assert.equal(e.sheet('照片').objects().length, 0);
  assert.ok(e.sheet('操作日志').objects().some((l) => l['动作'] === '删除' && l['编号'] === a.id && !l['详情'].includes('上课吵闹')));
  assert.match(submit(e, T1).id, /-002$/);
});

test('统计只算有效；导出按编号清单', () => {
  const e = env();
  const a = submit(e, T1), b = submit(e, T1);
  submit(e, T1, { targetType: '学会', targetName: '测试学会甲' });
  e.as(BOSS, () => e.get('adminVoid')(b.id, '误交'));
  const s = plain(e.as(BOSS, () => e.get('adminStats')({})));
  assert.equal(s.total, 2);
  assert.deepEqual(s.rows.map((r) => [r.name, r.count]).sort(), [['测试一甲', 1], ['测试学会甲', 1]]);
  const x = plain(e.as(BOSS, () => e.get('adminExportCsv')([a.id, b.id])));
  assert.equal(x.count, 2);
  assert.ok(x.csv.includes(a.id) && x.csv.includes(b.id));
});

test('老师只看到自己的投诉，而且不含内部备注', () => {
  const e = env();
  const { id } = submit(e, T1);
  e.as(BOSS, () => e.get('adminSetNote')(id, '内部看的'));
  submit(e, T2, { name: '测试老师乙' });
  const mine = plain(e.as(T1, () => e.get('listMyComplaints')()));
  assert.equal(mine.length, 1);
  assert.equal(mine[0].note, undefined);
});

test('批量贴上：有一行不对就整批不写（全局规范，维护者定 2026-12-14）', () => {
  const e = env();
  const u = plain(e.as(BOSS, () => e.get('adminBatchUnits')('测试二乙,班级\n测试学会乙,社团')));
  assert.equal(u.ok, false);
  assert.equal(u.errors[0].line, 2);
  assert.equal(e.sheet('班级学会').objects().length, 2, '一行都不能写进去');
  const t = plain(e.as(BOSS, () => e.get('adminBatchTeachers')('teacher03@school.test,测试老师丙\na123@school.test,学生')));
  assert.equal(t.ok, false);
  assert.ok(!e.sheet('教师').objects().some((x) => x['邮箱'] === 'teacher03@school.test'));
});

test('批量贴上：全部对才写，已有的跳过 / 更新', () => {
  const e = env();
  const u = plain(e.as(BOSS, () => e.get('adminBatchUnits')('测试二乙,班级\n测试一甲,班级')));
  assert.deepEqual([u.ok, u.added, u.skipped], [true, 1, 1]);
  const t = plain(e.as(BOSS, () => e.get('adminBatchTeachers')('teacher03@school.test,测试老师丙\n' + T1 + ',测试老师甲改')));
  assert.deepEqual([t.ok, t.added, t.updated], [true, 1, 1]);
});

/* 学校通讯录带出姓名（维护者定 2026-12-17：自动带出，老师可以改） */
const T3 = 'teacher03@school.test';

test('通讯录：名单上没有的老师，打开时带出 Google 上的名字，可以改（不锁）', () => {
  const e = env();
  e.g.dir.people[T3] = 'Test Teacher Three';
  e.g.dir.people['teacher033@school.test'] = '别人';   // 邮箱只是相像的不算
  const b = plain(e.as(T3, () => e.get('getTeacherBootstrap')()));
  assert.equal(b.name, 'Test Teacher Three');
  assert.equal(b.nameKnown, false, '不锁，老师可以改');
  assert.equal(b.nameFromDirectory, true);
  e.as(T3, () => e.get('getTeacherBootstrap')());
  assert.equal(e.g.dir.calls, 1, '查过就缓存，不再查');
});

test('通讯录：照带出的名字提交 → 教师表来源 = Google通讯录；之后从名单带出、锁住', () => {
  const e = env();
  e.g.dir.people[T3] = 'Test Teacher Three';
  e.as(T3, () => e.get('getTeacherBootstrap')());
  submit(e, T3, { name: 'Test Teacher Three' });
  const t = e.sheet('教师').objects().find((x) => x['邮箱'] === T3);
  assert.equal(t['姓名'], 'Test Teacher Three');
  assert.equal(t['来源'], 'Google通讯录');
  assert.ok(e.sheet('操作日志').objects().some((r) => String(r['详情']).includes('通讯录姓名')));
  const b = plain(e.as(T3, () => e.get('getTeacherBootstrap')()));
  assert.equal(b.nameKnown, true);
  assert.equal(b.nameFromDirectory, false);
});

test('通讯录：老师把带出的名字改掉再提交 → 用改过的，来源 = 自填', () => {
  const e = env();
  e.g.dir.people[T3] = 'Test Teacher Three';
  submit(e, T3, { name: '测试老师丙' });
  const t = e.sheet('教师').objects().find((x) => x['邮箱'] === T3);
  assert.equal(t['姓名'], '测试老师丙');
  assert.equal(t['来源'], '自填');
  assert.equal(e.sheet('投诉记录').objects()[0]['投诉者姓名'], '测试老师丙');
});

test('通讯录：查不到或出错 → 空白让老师自己填，照样能提交', () => {
  const e = env();
  let b = plain(e.as(T2, () => e.get('getTeacherBootstrap')()));
  assert.equal(b.name, '');
  assert.equal(b.nameFromDirectory, false);
  e.g.dir.fail = true;
  b = plain(e.as(T3, () => e.get('getTeacherBootstrap')()));
  assert.equal(b.name, '');
  assert.match(submit(e, T3, { name: '测试老师丙' }).id, /-001$/);
});

test('通讯录：名单上已经有的老师不查通讯录，名字照名单', () => {
  const e = env();
  e.g.dir.people[T1] = 'Other Name';
  const b = plain(e.as(T1, () => e.get('getTeacherBootstrap')()));
  assert.equal(b.name, '测试老师甲');
  assert.equal(e.g.dir.calls, 0);
});
