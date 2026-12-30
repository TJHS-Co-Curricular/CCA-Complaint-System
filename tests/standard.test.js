'use strict';
// 联课处各系统的统一标准（上层 CLAUDE.md，维护者定 2026-12-30）：共用格式版本、检查 / 更新授权、日期写法、年份锁。只用合成资料。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { load, read, SRC } = require('./load');
const { fakeGoogle, fakeJpegB64, DEPLOYER } = require('./fake-google');

const BOSS = 'boss@school.test', T1 = 'teacher01@school.test';
const URL_ = 'https://docs.google.com/spreadsheets/d/CENTRALCENTRALCENTRAL/edit';
const Y = new Date(Date.now() + 8 * 3600e3).getUTCFullYear();
const YH = ['年份', '状态', '操作人', '时间', '原因'];

/** 接上假的应用中心，T1 有一则今年的投诉、一则 2025 年的旧投诉 */
function env(opts) {
  const g = fakeGoogle({ directory: { [T1]: '测试老师甲' } }), logs = [];
  const { get } = load(Object.assign({}, g.stubs, { console: { log: (s) => logs.push(String(s)), warn() {}, error() {} } }));
  const call = (email, name, ...args) => { g.setMe(email); get('(function () { adminSetMemo_ = null; settingsMemo_ = null; })')(); return JSON.parse(JSON.stringify(get(name)(...args) ?? null)); };
  call(DEPLOYER, 'setup');
  call(BOSS, 'adminAddUnit', '班级', '测试一甲');
  g.central = [['邮箱', '姓名', '状态', 'complaint'], [BOSS, '测试主任', '使用中', '管理员']];
  if (!(opts && opts.off)) call(DEPLOYER, 'adminSaveCentralUrl', URL_);
  let n = 0;
  const upload = (token) => call(T1, 'uploadTempPhoto', { token, seq: 1, photo: fakeJpegB64(), thumb: fakeJpegB64(10) });
  const send = (token, p) => call(T1, 'submitComplaint', { token, targetType: '班级', targetName: '测试一甲', content: '测试', photos: [p] });
  const submit = () => { const t = (++n).toString(16).padStart(32, '0'); return send(t, upload(t)).id; };
  const sheet = (x) => g.ss.getSheetByName(x);
  const id = submit(), old = 'TS2025-001';
  // 把一行复制成 2025 年的旧记录
  const s = sheet('投诉记录'), at = (h) => s.data[0].indexOf(h), row = s.data[1].slice();
  row[at('编号')] = old; row[at('学年')] = 2025; row[at('提交时间')] = new Date('2025-03-04T14:05:09+08:00');
  s.data.push(row);
  const lock = (years) => { g.centralYears = [YH].concat(years.map((y) => [y, '锁住', '', '', ''])); g.cache._map.clear(); };
  const dump = () => JSON.stringify(g.ss.getSheets().map((x) => x.data));
  return { g, get, call, submit, upload, send, id, old, lock, dump, sheet, logs };
}

/* ---------- 共用格式版本 ---------- */

test('格式版本：没有这一行、1 = 认得；比 1 大、不是数字、没有「设定」分页 = 当成读不到，只剩系统账号', () => {
  const e = env();
  const adm = () => { e.g.cache._map.clear(); try { e.call(BOSS, 'adminGetLists'); return true; } catch (x) { return false; } };
  [[['项目', '值']], [['项目', '值'], ['共用格式版本', '']], [['项目', '值'], ['共用格式版本', '1']]].forEach((v) => { e.g.centralSet = v; assert.ok(adm(), JSON.stringify(v)); });
  [[['项目', '值'], ['共用格式版本', 2]], [['项目', '值'], ['共用格式版本', '新版']], [['甲', '乙']], null].forEach((v) => { e.g.centralSet = v; assert.ok(!adm(), JSON.stringify(v)); });
  e.g.centralSet = [['项目', '值'], ['共用格式版本', 2]];
  assert.match(e.call(DEPLOYER, 'adminGetLists').central.error, /共用格式版本 2，这个系统只认得 1/);
  assert.throws(() => e.submit(), /先不能保存/);
});

/* ---------- 年份锁 ---------- */

test('年份锁：同一年只认第一行；开放、看不懂的不算；少了栏抛错', () => {
  const parse = load({}).get('yearLockParse_');
  assert.deepEqual([...parse([YH, [2026, '锁住'], ['2027', '开放'], ['2027', '锁住'], [2025, ' 锁住 '], ['全部', '锁住']])], ['2025', '2026']);
  assert.throws(() => parse([['年份', '备注']]), /状态/);
});

test('年份锁：锁住的那一年全部写入都挡下（管理员、系统账号也一样），资料一格不变；别的年份照常', () => {
  const e = env();
  e.lock([2025]);
  const before = e.dump();
  [BOSS, DEPLOYER].forEach((who) => {
    assert.throws(() => e.call(who, 'adminSetNote', e.old, '改'), /2025 年已经锁住/);
    assert.throws(() => e.call(who, 'adminVoid', e.old, '原因'), /2025 年已经锁住/);
    assert.throws(() => e.call(who, 'adminRestore', e.old), /2025 年已经锁住/);
    assert.throws(() => e.call(who, 'adminDeleteComplaint', e.old, e.old, '原因'), /2025 年已经锁住/);
  });
  assert.throws(() => e.call(T1, 'withdrawComplaint', e.old), /2025 年已经锁住/);
  assert.equal(e.dump(), before);
  assert.equal(Object.values(e.g.drive.files).filter((f) => f.trashed).length, 0, '照片没有丢进回收站');
  assert.equal(e.call(BOSS, 'adminSetNote', e.id, '今年的可以改').note, '今年的可以改');
  assert.equal(e.call(T1, 'withdrawComplaint', e.id).status, '已撤回');
  assert.ok(e.submit());
});

test('年份锁：今年锁住 → 老师不能上传、不能提交、不能撤回，网页拿到原因；查看、统计、导出、名单照常；解锁就恢复', () => {
  const e = env(), t = 'a'.repeat(32), p = e.upload(t);
  e.lock([Y]);
  const before = e.dump(), files = Object.keys(e.g.drive.files).length;
  assert.throws(() => e.upload('b'.repeat(32)), /已经锁住/);
  assert.throws(() => e.send(t, p), /已经锁住/, '传完照片才锁住也挡下');
  assert.throws(() => e.call(T1, 'withdrawComplaint', e.id), /已经锁住/);
  assert.equal(e.dump(), before);
  assert.equal(Object.keys(e.g.drive.files).length, files);
  assert.match(e.call(T1, 'getTeacherBootstrap').locked, new RegExp(Y + ' 年已经锁住'));
  const mine = e.call(T1, 'listMyComplaints').find((r) => r.id === e.id);
  assert.ok(!mine.canWithdraw && /已经锁住/.test(mine.lockWhy));
  const all = e.call(BOSS, 'adminListComplaints');
  assert.deepEqual(Object.keys(all.locks), [String(Y)]);
  assert.equal(all.rows.length, 2);
  assert.equal(e.call(BOSS, 'adminStats', {}).total, 2);
  assert.equal(e.call(BOSS, 'adminExportCsv', [e.id]).count, 1);
  e.call(BOSS, 'adminAddUnit', '班级', '测试新班');
  e.lock([]);
  assert.ok(e.send(t, p).id);
});

test('年份锁：没接上、应用中心还没有「年份」分页 = 不锁；读得到才缓存 1 分钟，读不到不缓存', () => {
  const off = env({ off: true });
  off.lock([Y]);
  assert.ok(off.submit());
  const e = env();
  assert.equal(e.call(T1, 'getTeacherBootstrap').locked, '');
  e.lock([]);
  e.g.yearReads = 0; e.submit(); e.submit();
  assert.equal(e.g.yearReads, 1);
  e.g.cache._map.clear(); e.g.centralYears = [['坏掉']];
  assert.throws(() => e.submit(), /先不能保存/);
  e.g.centralYears = [YH];
  assert.ok(e.submit(), '恢复后马上能用');
});

test('年份锁：同一批重送（网络重试）照样回第一次的编号', () => {
  const e = env(), t = 'c'.repeat(32), p = e.upload(t), first = e.send(t, p).id;
  const fin = e.g.cache.get('fin_' + t);
  e.lock([Y]);
  e.g.cache.put('fin_' + t, fin);
  assert.equal(e.send(t, p).id, first);
});

test('年份锁：算哪一年 = 「学年」栏 → 编号 → 提交时间', () => {
  const f = env().get('complaintYear_');
  assert.equal(f({ '学年': 2026, '编号': 'TS2025-001' }), '2026');
  assert.equal(f({ '学年': '', '编号': 'TS2025-001' }), '2025');
  assert.equal(f({ '学年': '', '编号': 'x', '提交时间': new Date('2024-12-31T17:00:00Z') }), '2025', '学校时区');
});

/* ---------- 日期写法 ---------- */

test('日期：打 日.月.年 也认得 / 和 ISO；没有这一天、写错 = null；网页和后端同一个写法', () => {
  const back = load({}).get('dateIn_');
  const src = read('JsCommon.html'), at = src.indexOf('  function dateIn(s)'), end = src.indexOf('  /** 32 位十六进制');
  const front = new Function(src.slice(at, end) + '; return { dateIn: dateIn, human: human };')();
  const cases = { '05.01.2027': '2027-01-05', '5.1.2027': '2027-01-05', '5/1/2027': '2027-01-05', '2027-01-05': '2027-01-05', ' 29.02.2028 ': '2028-02-29', '': '',
    '29.02.2027': null, '31.04.2027': null, '13.13.2027': null, '2027': null, '5.1.27': null, 'abc': null };
  Object.keys(cases).forEach((k) => { assert.equal(back(k), cases[k], k); assert.equal(front.dateIn(k), cases[k], k); });
  assert.equal(front.human('2027-01-05'), '05.01.2027');
  assert.equal(front.human(''), '');
});

test('日期：给人看的都是 日.月.年 时:分；Sheet 里存的还是日期；统计两种写法都收，写错就说', () => {
  const e = env();
  const r = e.call(BOSS, 'adminListComplaints').rows.find((x) => x.id === e.old);
  assert.equal(r.time, '04.03.2025 14:05');
  assert.equal(r.date, '2025-03-04', '网页筛选比较用');
  assert.match(e.call(T1, 'listMyComplaints')[0].withdrawDeadline, /^\d\d\.\d\d\.\d{4} \d\d:\d\d$/);
  assert.match(e.call(BOSS, 'adminGetLists').teachers[0].added, /^\d\d\.\d\d\.\d{4}$/);
  assert.match(e.call(BOSS, 'adminListLogs')[0].time, /^\d\d\.\d\d\.\d{4} \d\d:\d\d$/);
  assert.ok(e.call(BOSS, 'adminExportCsv', [e.old]).csv.includes(',04.03.2025 14:05,'));
  assert.ok(e.sheet('投诉记录').objects()[0]['提交时间'].getTime() > 0);
  ['01.03.2025', '2025-03-01'].forEach((from) => assert.equal(e.call(BOSS, 'adminStats', { from, to: '31.03.2025' }).total, 1));
  assert.equal(e.call(BOSS, 'adminStats', { from: '01.03.2025' }).from, '2025-03-01');
  assert.throws(() => e.call(BOSS, 'adminStats', { from: '31.02.2025' }), /日期写法不对/);
});

test('日期：网页不用浏览器的日期格、不用 toLocale…（会跟着电脑变）', () => {
  fs.readdirSync(SRC).filter((f) => f.endsWith('.html')).forEach((f) => assert.doesNotMatch(read(f), /type="?date|toLocale(Date|Time)?String/, f));
});

/* ---------- 检查 / 更新授权 ---------- */

test('检查 / 更新授权：只有系统账号；都好了每样一行 ✔，写进执行日志，不改资料', () => {
  const e = env();
  e.g.centralClubs = [['代码', '学会名称', '状态'], ['A01', '测试学会甲', '使用中']];
  e.g.dir.people[DEPLOYER] = '测试系统账号';
  e.lock([2025]);
  [T1, BOSS].forEach((x) => assert.throws(() => e.call(x, 'appMenuAuth'), /只有/));
  const before = e.dump(), r = e.call(DEPLOYER, 'appMenuAuth');
  assert.match(r, /^授权都好了。/);
  ['数据库 Sheet', '联课处应用中心：权限', '年份锁：读得到（锁住：2025）', '学会名单：读得到（1 个', '照片根文件夹', '触发器：装好了', '学校通讯录：查得到'].forEach((x) => assert.match(r, new RegExp('✔ [^\\n]*' + x.replace(/[()]/g, '\\$&')), x));
  assert.doesNotMatch(r, /✘/);
  assert.match(r, /管理部署 › 编辑 › 新版本/);
  assert.equal(e.logs[e.logs.length - 1], r);
  assert.equal(e.dump(), before);
});

test('检查 / 更新授权：还没授权给网址；一样坏了只标那一样；通讯录查不到、还没接上只是提醒', () => {
  const e = env();
  e.g.auth = 'REQUIRED';
  assert.match(e.call(DEPLOYER, 'appMenuAuth'), /^授权还没完成。[\s\S]*✘ 还要授权[^\n]*https:\/\/accounts\.google\.test\/auth/);
  e.g.auth = 'NOT_REQUIRED'; e.g.dir.fail = true; e.g.triggers.length = 0;
  const r = e.call(DEPLOYER, 'appMenuAuth');
  assert.match(r, /^授权好了，但有 ✘ 的要处理。/);
  assert.match(r, /✘ 每天清理[^\n]*setup\(\)/);
  assert.match(r, /・ 学校通讯录/);
  assert.match(r, /✔ 数据库 Sheet/);
  const off = env({ off: true });
  assert.match(off.call(DEPLOYER, 'appMenuAuth'), /・ 联课处应用中心：还没接上/);
});

/* ---------- 试算表选单（照联课处应用中心，维护者定 2026-12-30） ---------- */

test('选单：和应用中心一样两项；系统账号按了弹出结果，初始化只补不改', () => {
  const e = env();
  e.g.bound = true;
  e.g.setMe(DEPLOYER); e.get('onOpen')();
  assert.deepEqual(e.g.menu, { name: '投诉记录系统', items: [['初始化 / 修复分页', 'appMenuInit'], ['检查 / 更新授权', 'appMenuAuth']] });
  e.call(DEPLOYER, 'appMenuAuth');
  assert.match(e.g.alerts.pop(), /✔ 数据库 Sheet/);
  const rows = e.sheet('投诉记录').objects();
  e.call(DEPLOYER, 'appMenuInit');
  assert.match(e.g.alerts.pop(), /^完成。/);
  assert.deepEqual(e.sheet('投诉记录').objects(), rows);
  assert.ok(JSON.parse(read('appsscript.json')).oauthScopes.includes('https://www.googleapis.com/auth/script.container.ui'));
});

test('选单：执行的人 = 按的人，所以要是试算表拥有者；别的编辑者、管理员、查不到拥有者都挡下，资料不变', () => {
  const e = env();
  e.g.bound = true;
  const before = e.dump();
  [T1, BOSS].forEach((x) => { e.g.effective = x; ['appMenuInit', 'appMenuAuth', 'setup'].forEach((f) => assert.throws(() => e.call(x, f), /只有/, x + ' ' + f)); });
  e.g.effective = ''; e.g.ss.g.owner = '';
  ['appMenuInit', 'appMenuAuth'].forEach((f) => assert.throws(() => e.call(DEPLOYER, f), /只有/));
  assert.equal(e.dump(), before);
  assert.equal(e.g.alerts.length, 0);
});

test('选单：没填 SPREADSHEET_ID 就用这一份；填了别的试算表就停下来说明', () => {
  const e = env();
  e.g.bound = true;
  delete e.g.props._store.SPREADSHEET_ID;
  e.call(DEPLOYER, 'appMenuInit');
  assert.equal(e.g.props._store.SPREADSHEET_ID, 'SHEET_TEST');
  e.g.props._store.SPREADSHEET_ID = 'OTHER_SHEET';
  assert.throws(() => e.call(DEPLOYER, 'appMenuInit'), /不是这一份试算表/);
  assert.match(e.call(DEPLOYER, 'appMenuAuth'), /✘ 脚本属性 SPREADSHEET_ID 不是这一份/);
});

/* ---------- 班级从应用中心的学生资料整理（维护者定 2026-12-30） ---------- */

const SH = ['学号', '年份', '姓名', '班级'];
const setTab = (stamp) => [['项目', '值'], ['共用格式版本', 1], ['学生资料试算表', 'https://docs.google.com/spreadsheets/d/STUDENTSTUDENTSTUDENT/edit'], ['学生资料更新时间', stamp]];
const stu = (y, ...cls) => cls.map((c, i) => ['A0000' + i, y, '测试学生' + i, c]);

test('班级：今年的去重复；今年没有用最近一年；明年的先不用；一年都没有就抛错', () => {
  const pick = load({}).get('classesPick_'), p = (rows) => { const r = pick(rows, 2027); return [r.year, ...r.list]; };
  assert.deepEqual(p([[2027, '初一A'], ['2027', ' 初一 a '], [2027, '初一B'], [2027, ''], [2026, '旧班'], [2028, '明年班']]), ['2027', '初一A', '初一B']);
  assert.deepEqual(p([[2025, '更旧'], [2026, '旧班'], [2027, ''], [2028, '明年班']]), ['2026', '旧班']);
  assert.throws(() => p([[2028, '明年班'], ['', '甲']]), /还没有今年或之前/);
});

test('班级：看对照、按一次才改用；之后不能在这里改；学会不受影响；学生改了会跟着换；读不到照用上一次的', () => {
  const e = env();
  const names = () => e.call(T1, 'getTeacherBootstrap').units.filter((u) => u.type === '班级').map((u) => u.name).sort();
  const clear = () => e.g.cache._map.clear();
  e.call(BOSS, 'adminAddUnit', '班级', '测试旧写法');
  assert.match(e.call(BOSS, 'adminGetLists').classes.error, /还没有建立学生资料/);
  assert.throws(() => e.call(BOSS, 'adminConnectClasses'), /没有改用/);
  e.g.centralSet = setTab('1');
  e.g.students = [SH, ...stu(Y - 1, '去年班'), ...stu(Y, '测试一甲', '测试一甲', '测试一乙')];
  const st = e.call(BOSS, 'adminGetLists').classes;
  assert.deepEqual([st.on, st.count, st.year, st.onlyHere, st.onlyCentral], [false, 2, String(Y), ['测试旧写法'], ['测试一乙']]);
  assert.deepEqual(names(), ['测试一甲', '测试旧写法'], '还没按 = 照用自己的');
  assert.throws(() => e.call(T1, 'adminConnectClasses'), /只有管理员能用/);
  assert.equal(e.call(BOSS, 'adminConnectClasses').classes.on, true);
  assert.deepEqual(names(), ['测试一乙', '测试一甲']);
  assert.throws(() => e.call(BOSS, 'adminConnectClasses'), /已经改用/);
  ['adminAddUnit', 'adminRenameUnit', 'adminSetUnitEnabled'].forEach((f) => assert.throws(() => e.call(BOSS, f, '班级', '测试一甲', '改'), /照学生资料/, f));
  assert.throws(() => e.call(BOSS, 'adminBatchUnits', '某会,学会\n某班,班级'), /照学生资料/);
  assert.ok(e.call(BOSS, 'adminAddUnit', '学会', '测试学会乙').units.some((u) => u.name === '测试学会乙'), '学会还没改用，照样可以改');
  assert.ok(e.submit(), '用新名单提交得到');
  assert.equal(e.call(BOSS, 'adminListComplaints').rows.length, 3, '旧投诉不动');
  // 没改过就不再读整份；改了才读
  clear(); e.g.readCols = []; names(); assert.deepEqual(e.g.readCols, []);
  e.g.students.push(...stu(Y, '测试二甲')); e.g.centralSet = setTab('2'); clear();
  assert.ok(names().includes('测试二甲'));
  assert.deepEqual(e.g.readCols, ['年份', '班级'], '只读这两栏，不读姓名、学号');
  assert.doesNotMatch(JSON.stringify(e.g.props._store) + e.dump(), /测试学生|A0000/, '学生姓名、学号没有存进本系统');
  const now = names();
  e.g.students = null; e.g.centralSet = setTab('3'); clear();
  assert.deepEqual(names(), now);
  assert.match(e.call(BOSS, 'adminGetLists').classes.error, /没有权限/);
  e.call(DEPLOYER, 'adminSaveCentralUrl', '');
  assert.deepEqual(names(), ['测试一甲', '测试旧写法'], '清空网址就退回自己的');
});

test('班级：跨年自动换（同一版学生资料也会重新看是哪一年）', () => {
  const e = env();
  e.g.centralSet = setTab('1');
  e.g.students = [SH, ...stu(Y, '今年班')];
  e.call(BOSS, 'adminConnectClasses');
  const copy = JSON.parse(e.g.props._store.CENTRAL_CLASSES);
  copy.year = String(Y - 1); copy.list = ['去年班']; copy.mark = copy.mark.replace(String(Y), String(Y - 1));
  e.g.props._store.CENTRAL_CLASSES = JSON.stringify(copy);
  e.g.cache._map.clear();
  assert.ok(e.call(T1, 'getTeacherBootstrap').units.some((u) => u.name === '今年班'));
});

/* ---------- 外观和设定页跟其他联课处系统一致（70-web-ui 第 7 节，维护者定 2026-12-30） ---------- */

test('外观：校蓝主色、浅蓝灰底，亮暗两套都不再有绿色；用词是「系统设定」「重新载入」', () => {
  const th = read('Theme.html');
  ['--accent: #1f4e79', '--bg: #f5f7fa', '--bar-bg: #12304d', '--bar-gold: #d9b15a'].forEach((x) => assert.ok(th.includes(x), x));
  assert.equal(th.split('--accent: #3f7fbf').length, 3, '深色两段一样');
  assert.doesNotMatch(th, /#2f6f5e|#5fb39a|#f5f5f2|#161716/i);
  fs.readdirSync(SRC).forEach((f) => assert.doesNotMatch(read(f), /系统设置|重新整理/, f));
});

test('设定页：保存要先有改动才能按；别人刚改过同一项就挡下；没动的项目不会盖掉别人的修改', () => {
  assert.match(read('PageAdmin.html'), /id="set-save" type="button" disabled>保存</);
  const e = env(), a = e.call(BOSS, 'adminGetSettings').values, p = e.g.props._store;
  // 测试环境的文件夹 ID 太短，换成格式对的
  const fix = (v) => Object.assign({}, v, { SPREADSHEET_ID: 'SHEET_TEST' });
  const id = a.ROOT_FOLDER_ID.length < 10 ? 'NEWFOLDER_TEST' : a.ROOT_FOLDER_ID;
  p.ROOT_FOLDER_ID = id;
  const old = fix(Object.assign({}, a, { ROOT_FOLDER_ID: id }));
  e.call(DEPLOYER, 'adminSaveSettings', Object.assign({}, old, { WITHDRAW_DAYS: '7' }), old);   // 别人先改了撤回天数
  assert.throws(() => e.call(BOSS, 'adminSaveSettings', Object.assign({}, old, { WITHDRAW_DAYS: '5' }), old), /别人刚改过：提交后几天内可以撤回/);
  assert.equal(p.WITHDRAW_DAYS, '7');
  assert.deepEqual(e.call(BOSS, 'adminSaveSettings', Object.assign({}, old, { MAX_PHOTOS: '4' }), old).changed, ['MAX_PHOTOS']);
  assert.deepEqual([p.WITHDRAW_DAYS, p.MAX_PHOTOS], ['7', '4']);
});

test('设定页：照片根文件夹、数据库 Sheet 只有系统账号能改，别人看到灰格（维护者定 2026-12-31）', () => {
  const e = env();
  const g = e.call(BOSS, 'adminGetSettings');
  assert.equal(g.isSystem, false);
  assert.equal(e.call(DEPLOYER, 'adminGetSettings').isSystem, true);
  assert.deepEqual(g.defs.filter((d) => d.ownerOnly).map((d) => d.key), ['ROOT_FOLDER_ID', 'SPREADSHEET_ID']);
  const js = read('JsAdmin.html');
  assert.match(js, /ro = d\.ownerOnly && !s\.isSystem/);
  assert.match(js, /ro \? ' disabled title="要用系统账号登入才能填"'/);
});
