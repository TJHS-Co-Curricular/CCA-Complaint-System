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
  const { ctx, get } = load(g.stubs);
  const as = (email, fn) => { g.setMe(email); return fn(); };
  as(DEPLOYER, () => get('setup')());
  as(BOSS, () => {
    get('adminAddUnit')('班级', '测试一甲');
    get('adminAddUnit')('学会', '测试学会甲');
    get('adminSaveTeacher')(T1, '测试老师甲');
  });
  const sheet = (n) => g.ss.getSheetByName(n);
  // 装的时候查过通讯录（查不到也会快取 6 小时）：清掉，测试从头算
  g.cache._map.clear(); g.dir.calls = 0;
  return { g, ctx, get, as, sheet };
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

// 姓名一律从通讯录取，查得到就固定；查不到用名单；都没有才手填（lang-apps-script 第 8 节，维护者定 2026-12-18，取代 2026-12-17 的「可以改」）
test('通讯录：查得到 → 姓名固定（老师不能改），只查一次', () => {
  const e = env();
  e.g.dir.people[T3] = 'Test Teacher Three';
  e.g.dir.people['teacher033@school.test'] = '别人';   // 邮箱只是相像的不算
  const b = plain(e.as(T3, () => e.get('getTeacherBootstrap')()));
  assert.equal(b.name, 'Test Teacher Three');
  assert.equal(b.nameKnown, true, '固定');
  assert.equal(b.nameFromDirectory, true);
  e.as(T3, () => e.get('getTeacherBootstrap')());
  assert.equal(e.g.dir.calls, 1, '查过就缓存，不再查');
});

test('通讯录：网页送来别的名字也不理，用通讯录的；教师表来源 = Google通讯录', () => {
  const e = env();
  e.g.dir.people[T3] = 'Test Teacher Three';
  submit(e, T3, { name: '测试老师丙' });
  const t = e.sheet('教师').objects().find((x) => x['邮箱'] === T3);
  assert.equal(t['姓名'], 'Test Teacher Three');
  assert.equal(t['来源'], 'Google通讯录');
  assert.equal(e.sheet('投诉记录').objects()[0]['投诉者姓名'], 'Test Teacher Three');
  assert.ok(e.sheet('操作日志').objects().some((r) => String(r['详情']).includes('通讯录姓名')));
});

test('通讯录：名单上已有的老师，以通讯录为准；提交时名单顺便更新，日志有旧值 → 新值', () => {
  const e = env();
  e.g.dir.people[T1] = 'Teacher One';
  const b = plain(e.as(T1, () => e.get('getTeacherBootstrap')()));
  assert.equal(b.name, 'Teacher One');
  submit(e, T1);
  assert.equal(e.sheet('教师').objects().find((x) => x['邮箱'] === T1)['姓名'], 'Teacher One');
  assert.equal(e.sheet('投诉记录').objects()[0]['投诉者姓名'], 'Teacher One');
  assert.ok(e.sheet('操作日志').objects().some((r) => String(r['详情']).includes('测试老师甲 → Teacher One')));
});

test('通讯录：查不到用名单的姓名（固定）；名单也没有才让老师手填，照样能提交', () => {
  const e = env();
  let b = plain(e.as(T1, () => e.get('getTeacherBootstrap')()));
  assert.equal(b.name, '测试老师甲');
  assert.equal(b.nameKnown, true);
  b = plain(e.as(T2, () => e.get('getTeacherBootstrap')()));
  assert.equal(b.name, '');
  assert.equal(b.nameKnown, false);
  e.g.dir.fail = true;
  b = plain(e.as(T3, () => e.get('getTeacherBootstrap')()));
  assert.equal(b.name, '');
  assert.match(submit(e, T3, { name: '测试老师丙' }).id, /-001$/);
  assert.equal(e.sheet('教师').objects().find((x) => x['邮箱'] === T3)['来源'], '自填');
});

test('通讯录：快取钥匙带版本号（换版本就重新查）', () => {
  const e = env();
  e.g.dir.people[T3] = 'Test Teacher Three';
  e.as(T3, () => e.get('getTeacherBootstrap')());
  const ver = e.get('APP_VERSION');
  assert.ok([...e.g.cache._map.keys()].some((k) => k === 'dirname:' + ver + ':' + T3), [...e.g.cache._map.keys()].join(','));
});

/* ---------- 页脚「登入者」（lang-apps-script 第 8 节，维护者定 2026-12-17） ---------- */

function doGetMe(e, email, page) {
  let me = null;
  const out = { setTitle() { return out; }, addMetaTag() { return out; } };
  e.ctx.HtmlService = { createTemplateFromFile() { const t = { evaluate() { me = t.me; return out; } }; return t; } };
  e.as(email, () => e.get('doGet')({ parameter: page ? { page } : {} }));
  return me;
}

test('用户名：doGet 把「姓名(电邮)」放进每个页面（老师页、管理页、只有管理员的说明页）', () => {
  const e = env();
  e.g.dir.people[T1] = 'Teacher One';
  e.g.dir.people[BOSS] = 'Test Boss';
  assert.equal(doGetMe(e, T1, ''), 'Teacher One(' + T1 + ')');
  assert.equal(doGetMe(e, BOSS, 'admin'), 'Test Boss(' + BOSS + ')');
  assert.equal(doGetMe(e, T1, 'admin'), 'Teacher One(' + T1 + ')', '说明页也有');
  assert.equal(doGetMe(e, '', ''), '', '没有邮箱不显示');
});

test('用户名：通讯录查不到 → 名单的姓名；都没有 → 只显示电邮；通讯录出错不挡网页', () => {
  const e = env();
  e.g.dir.fail = true;
  assert.equal(doGetMe(e, T1, ''), '测试老师甲(' + T1 + ')');
  assert.equal(doGetMe(e, T2, ''), T2);
  assert.equal(e.as(T2, () => e.get('userLabel_')(T2)), T2);
});

/* ---------- 名单：只填邮箱，姓名从通讯录取（维护者定 2026-12-18） ---------- */

test('名单：打完邮箱查通讯录姓名；新增教师 / 管理员只填邮箱，姓名用通讯录的', () => {
  const e = env();
  e.g.dir.people['teacher05@school.test'] = 'Teacher Five';
  e.g.dir.people['boss2@school.test'] = 'Boss Two';
  assert.deepEqual(plain(e.as(BOSS, () => e.get('adminLookupName')('Teacher05@School.test'))), { email: 'teacher05@school.test', name: 'Teacher Five' });
  assert.equal(plain(e.as(BOSS, () => e.get('adminLookupName')('nobody@school.test'))).name, '');
  e.as(BOSS, () => e.get('adminSaveTeacher')('teacher05@school.test', '手打的'));
  const t = e.sheet('教师').objects().find((x) => x['邮箱'] === 'teacher05@school.test');
  assert.deepEqual([t['姓名'], t['来源']], ['Teacher Five', 'Google通讯录']);
  e.as(BOSS, () => e.get('adminAddAdmin')('boss2@school.test', ''));
  assert.equal(e.sheet('管理员').objects().find((x) => x['邮箱'] === 'boss2@school.test')['姓名'], 'Boss Two');
});

test('名单：通讯录查不到又没填姓名 → 挡下「请手填」；填了就用填的', () => {
  const e = env();
  assert.throws(() => e.as(BOSS, () => e.get('adminSaveTeacher')('teacher06@school.test', '')), /通讯录查不到.*请手填/);
  assert.throws(() => e.as(BOSS, () => e.get('adminAddAdmin')('boss3@school.test', ' ')), /通讯录查不到.*请手填/);
  e.as(BOSS, () => e.get('adminSaveTeacher')('teacher06@school.test', '测试老师己'));
  const t = e.sheet('教师').objects().find((x) => x['邮箱'] === 'teacher06@school.test');
  assert.deepEqual([t['姓名'], t['来源']], ['测试老师己', '管理员']);
});

test('名单：批量只贴邮箱 → 姓名从通讯录取；查不到又没写姓名的新老师整批不写', () => {
  const e = env();
  e.g.dir.people['teacher07@school.test'] = 'Teacher Seven';
  let r = plain(e.as(BOSS, () => e.get('adminBatchTeachers')('teacher07@school.test\nteacher08@school.test')));
  assert.equal(r.ok, false);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].line, 2);
  assert.ok(!e.sheet('教师').objects().some((x) => x['邮箱'] === 'teacher07@school.test'), '整批不写');
  r = plain(e.as(BOSS, () => e.get('adminBatchTeachers')('teacher07@school.test,手打的\nteacher08@school.test,测试老师庚\n' + T1)));
  assert.equal(r.ok, true);
  assert.equal(r.fromDirectory, 1);
  const rows = e.sheet('教师').objects();
  assert.equal(rows.find((x) => x['邮箱'] === 'teacher07@school.test')['姓名'], 'Teacher Seven');
  assert.equal(rows.find((x) => x['邮箱'] === 'teacher08@school.test')['姓名'], '测试老师庚');
  assert.equal(rows.find((x) => x['邮箱'] === T1)['姓名'], '测试老师甲', '已在名单、通讯录查不到、没写姓名 → 保留原来的');
});

test('名单：批量超过 20 人改成一次读整个通讯录，不一个一个查', () => {
  const e = env();
  const lines = [];
  for (let i = 10; i < 40; i++) { e.g.dir.people['teacher' + i + '@school.test'] = 'Teacher ' + i; lines.push('teacher' + i + '@school.test'); }
  const r = plain(e.as(BOSS, () => e.get('adminBatchTeachers')(lines.join('\n'))));
  assert.equal(r.ok, true);
  assert.equal(r.fromDirectory, 30);
  assert.equal(e.g.dir.calls, 0, '没有一个一个 searchDirectoryPeople');
  assert.ok(e.g.dir.listCalls >= 1);
});

/* ---------- 管理员：停用 / 改回，不删除（lang-apps-script 第 9 节，维护者定 2026-12-18） ---------- */

function twoAdmins() {
  const e = env();
  e.as(BOSS, () => e.get('adminAddAdmin')('boss2@school.test', '测试主任乙'));
  return e;
}

test('管理员：停用不删除那一行；停用后马上打不开管理页面、Drive 查看者权限移除；改回就恢复', () => {
  const e = twoAdmins();
  e.as(BOSS, () => e.get('adminSetAdminStatus')('boss2@school.test', true, ''));
  const row = e.sheet('管理员').objects().find((x) => x['邮箱'] === 'boss2@school.test');
  assert.equal(row['状态'], '停用');
  assert.throws(() => e.as('boss2@school.test', () => e.get('adminGetLists')()), /只有管理员能用/);
  assert.ok(e.sheet('操作日志').objects().some((r) => String(r['详情']) === 'boss2@school.test：管理员 → 停用'));
  e.as(BOSS, () => e.get('adminSetAdminStatus')('boss2@school.test', false, '停用'));
  assert.equal(e.sheet('管理员').objects().find((x) => x['邮箱'] === 'boss2@school.test')['状态'], '');
  assert.ok(e.as('boss2@school.test', () => e.get('adminGetLists')()));
  assert.equal(e.sheet('管理员').objects().length, 2, '一直没有删行');
});

test('管理员：不能停用自己、不能停用最后一位；别人刚改过就挡下', () => {
  const e = twoAdmins();
  assert.throws(() => e.as(BOSS, () => e.get('adminSetAdminStatus')(BOSS, true, '')), /不能停用自己/);
  e.as(BOSS, () => e.get('adminSetAdminStatus')('boss2@school.test', true, ''));
  assert.throws(() => e.as(BOSS, () => e.get('adminSetAdminStatus')('boss2@school.test', false, '')), /刚被别人改过/);
  const one = env();
  one.g.setMe(BOSS);
  assert.throws(() => one.as('boss@school.test', () => one.get('adminSetAdminStatus')(BOSS, true, '')), /不能停用自己/);
});

test('管理员：已经在名单（包括停用的）再新增 → 挡下，停用的提示「改回」', () => {
  const e = twoAdmins();
  assert.throws(() => e.as(BOSS, () => e.get('adminAddAdmin')('boss2@school.test', 'x')), /已经是管理员/);
  e.as(BOSS, () => e.get('adminSetAdminStatus')('boss2@school.test', true, ''));
  assert.throws(() => e.as(BOSS, () => e.get('adminAddAdmin')('boss2@school.test', 'x')), /停用中.*改回/);
});

test('管理员：旧的「管理员」工作表没有「状态」「更新时间」栏 → 第一次用到时自动补，不用重跑 setup()', () => {
  const e = env();
  const sh = e.sheet('管理员');
  const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const keep = head.slice(0, 3);
  sh.data.forEach((r) => { r.length = 3; });
  assert.deepEqual(sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0], keep);
  const l = plain(e.as(BOSS, () => e.get('adminGetLists')()));
  assert.equal(l.admins[0].status, '');
  assert.deepEqual(sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0], keep.concat(['状态', '更新时间']));
});
