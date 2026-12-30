'use strict';
// 统一权限（lang-apps-script-permission.md）+ 接上后照片只经过网页看（方案 A）。维护者定 2026-12-18。只用合成资料。

const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load');
const { fakeGoogle, fakeJpegB64, DEPLOYER } = require('./fake-google');

const BOSS = 'boss@school.test', T1 = 'teacher01@school.test', C1 = 'c1@school.test';
const URL_ = 'https://docs.google.com/spreadsheets/d/CENTRALCENTRALCENTRAL/edit';
const H = ['邮箱', '姓名', '状态', '备注', 'portal', 'venue', 'complaint'];
const table = () => [H, ['C1@school.test', '中央管理员', '使用中', '', '', '', '管理员'], ['off@school.test', '', '停用', '', '', '', '管理员'],
  ['oth@school.test', '', '使用中', '', '管理员', '管理员', ''], ['bad@school.test', '', '使用中', '', '', '', '老师'],
  ['oth@school.test', '重复', '使用中', '', '', '', '管理员'], ['a123456@school.test', '', '使用中', '', '', '', '管理员']];

function env() {
  const g = fakeGoogle({ directory: { 'local2@school.test': '测试本地二' } });
  const { get } = load(g.stubs);
  // 每次呼叫 = 一次新的执行（真的 Apps Script 每次请求全局变量都从头来）
  const as = (email, fn) => { g.setMe(email); get('(function () { adminSetMemo_ = null; settingsMemo_ = null; })')(); return fn(); };
  const call = (email, name, ...args) => JSON.parse(JSON.stringify(as(email, () => get(name)(...args)) ?? null));
  as(DEPLOYER, () => get('setup')());
  call(BOSS, 'adminAddUnit', '班级', '测试一甲');
  call(BOSS, 'adminAddAdmin', 'local2@school.test', '');
  const isAdm = (e) => { try { call(e, 'adminGetLists'); return true; } catch (err) { if (!/只有管理员能用|仅供教师/.test(err.message)) throw err; return false; } };
  const token = 'f'.repeat(32);
  const p = call(T1, 'uploadTempPhoto', { token, seq: 1, photo: fakeJpegB64(), thumb: fakeJpegB64(10) });
  const id = call(T1, 'submitComplaint', { token, targetType: '班级', targetName: '测试一甲', content: '测试', name: '测试老师甲', photos: [p] }).id;
  const readers = () => g.perms.filter((x) => x.role === 'reader').map((x) => x.emailAddress).sort();
  const connect = () => { g.central = table(); return call(DEPLOYER, 'adminSaveCentralUrl', URL_); };
  return { g, get, as, call, isAdm, id, readers, connect };
}

test('没接上：和以前一样，不去读；旧管理员有 Drive 链接；系统账号也算管理员', () => {
  const e = env();
  assert.ok(e.id);
  assert.ok(e.isAdm(BOSS) && e.isAdm('local2@school.test') && e.isAdm(DEPLOYER) && !e.isAdm(C1) && !e.isAdm(T1));
  assert.equal(e.g.centralReads, 0);
  assert.equal(e.call(BOSS, 'adminGetLists').central.on, false);
  assert.deepEqual(e.readers(), [BOSS, 'local2@school.test']);
  assert.match(e.call(BOSS, 'adminListComplaints').rows[0].folderUrl, /drive\.google/);
  assert.match(e.call(BOSS, 'getPhotoFull', e.id, 1).fileUrl, /drive\.google/);
});

test('来源：只有系统账号能改；读不到、网址不对、没有 complaint 那一栏都不保存', () => {
  const e = env();
  assert.throws(() => e.call(BOSS, 'adminSaveCentralUrl', URL_), /只有系统账号/);
  assert.throws(() => e.call(T1, 'adminSaveCentralUrl', URL_), /只有管理员能用/);
  assert.throws(() => e.call(DEPLOYER, 'adminSaveCentralUrl', URL_), /没有保存。读不到/);
  assert.throws(() => e.call(DEPLOYER, 'adminSaveCentralUrl', 'https://example.com/x'), /网址要像/);
  e.g.central = [H.slice(0, 6)];
  assert.throws(() => e.call(DEPLOYER, 'adminSaveCentralUrl', URL_), /complaint/);
  assert.ok(!e.g.props._store.CENTRAL_PERM_URL && e.isAdm(BOSS));
  assert.deepEqual(e.readers(), [BOSS, 'local2@school.test'], '没接上就不动照片权限');
});

test('接上：只看 complaint 那一栏；停用、别的角色、重复行、学生账号都不算；旧名单和 BOOTSTRAP_ADMIN 不再有效', () => {
  const e = env();
  const r = e.connect();
  assert.equal(r.lists.central.url, URL_);
  assert.deepEqual(r.lists.central.admins, [{ email: 'a123456@school.test', name: '' }, { email: C1, name: '中央管理员' }]);
  assert.ok(e.isAdm(C1) && e.isAdm(DEPLOYER));
  [BOSS, 'local2@school.test', 'off@school.test', 'oth@school.test', 'bad@school.test', 'a123456@school.test', T1].forEach((x) => assert.ok(!e.isAdm(x), x));
  e.g.centralReads = 0; e.isAdm(C1); e.isAdm(T1);
  assert.equal(e.g.centralReads, 0, '1 分钟内用快取');
  const l = e.call(C1, 'adminGetLists');
  assert.ok(l.central.on && !l.central.isSystem && l.central.url === undefined && !l.admins.length && !l.bootstrap, '网址只给系统账号');
  assert.throws(() => e.call(C1, 'adminAddAdmin', 'x@school.test', '某人'), /联课处应用中心/);
  assert.throws(() => e.call(C1, 'adminSetAdminStatus', BOSS, true, ''), /联课处应用中心/);
});

test('接上：收回照片文件夹的查看者；别人手动给的不动，但会提醒；网页照样看得到照片，没有 Drive 链接', () => {
  const e = env();
  e.g.perms.push({ id: 'sys', type: 'user', role: 'owner', emailAddress: DEPLOYER }, { id: 'm1', type: 'user', role: 'writer', emailAddress: 'manual@school.test' });
  const r = e.connect();
  assert.deepEqual(e.readers(), []);
  assert.deepEqual(e.g.perms.map((x) => x.id), ['sys', 'm1']);
  assert.match(r.warnings.join(), /manual@school\.test（writer）/);
  assert.doesNotMatch(r.warnings.join(), new RegExp(DEPLOYER));
  const row = e.call(C1, 'adminListComplaints').rows[0], full = e.call(C1, 'getPhotoFull', e.id, 1);
  assert.equal(row.folderUrl, '');
  assert.ok(full.src.startsWith('data:image/jpeg') && full.fileUrl === '');
  assert.ok(e.call(C1, 'getThumbs', [e.id])[e.id][0].src);
  assert.equal(e.call(C1, 'adminSetNote', e.id, '备注').folderUrl, '');
  assert.match(e.call(DEPLOYER, 'getPhotoFull', e.id, 1).fileUrl, /drive\.google/, '系统账号自己打得开');
  assert.equal(e.call(C1, 'adminGetSettings').photoDirect, false);
  assert.throws(() => e.call('off@school.test', 'getPhotoFull', e.id, 1), /没有权限/);
  assert.ok(e.call(T1, 'getPhotoFull', e.id, 1).src, '老师照样看得到自己的照片');
  const csv = e.call(C1, 'adminExportCsv', [e.id]).csv;
  assert.ok(csv.includes('?page=admin&id=' + e.id) && !/drive\.google/.test(csv));
});

test('接上后：再跑 setup()、换根文件夹，都不会把查看者加回去', () => {
  const e = env();
  e.connect();
  e.as(DEPLOYER, () => e.get('setup')());
  assert.deepEqual(e.readers(), []);
  const s = e.call(C1, 'adminGetSettings').values;
  s.ROOT_FOLDER_ID = 'NEWFOLDER_TEST';
  s.SPREADSHEET_ID = 'SHEET_TEST';
  assert.throws(() => e.call(C1, 'adminSaveSettings', s), /只有系统账号可以改：照片根文件夹 ID/);   // 维护者定 2026-12-31
  assert.notEqual(e.g.props._store.ROOT_FOLDER_ID, 'NEWFOLDER_TEST');
  e.call(DEPLOYER, 'adminSaveSettings', s);
  assert.equal(e.g.props._store.ROOT_FOLDER_ID, 'NEWFOLDER_TEST');
  assert.deepEqual(e.readers(), []);
});

// 2026-12-18 定的是「老师照样可以提交」；2026-12-30 加年份锁后，读不到 = 不知道有没有锁 → 先不让保存（各系统一样）
test('读不到：没有人是管理员，不退回旧名单；老师打得开、但先不能提交；恢复后马上能用', () => {
  const e = env();
  e.connect();
  e.g.central = null; e.g.cache._map.clear();
  assert.ok(!e.isAdm(C1) && !e.isAdm(BOSS) && e.isAdm(DEPLOYER));
  assert.match(e.call(DEPLOYER, 'adminGetLists').central.error, /读不到统一权限/);
  assert.ok(e.call(T1, 'getTeacherBootstrap').units.length);
  const token = 'e'.repeat(32), up = () => e.call(T1, 'uploadTempPhoto', { token, seq: 1, photo: fakeJpegB64(), thumb: fakeJpegB64(10) });
  assert.match(e.call(T1, 'getTeacherBootstrap').locked, /现在读不到联课处应用中心/);
  assert.throws(up, /先不能保存/);
  assert.equal(e.call(T1, 'listMyComplaints').length, 1, '看资料照常');
  e.g.central = table();
  assert.ok(e.isAdm(C1));
  assert.ok(e.call(T1, 'submitComplaint', { token, targetType: '班级', targetName: '测试一甲', content: '测试二', photos: [up()] }).id);
});

test('清空网址：退回自己的名单，停用的人不加回，其他人加回查看者', () => {
  const e = env();
  e.call(BOSS, 'adminSetAdminStatus', 'local2@school.test', true, '');
  e.connect();
  const r = e.call(DEPLOYER, 'adminSaveCentralUrl', '');
  assert.equal(r.lists.central.on, false);
  assert.ok(e.isAdm(BOSS) && !e.isAdm(C1) && !e.isAdm('local2@school.test'));
  assert.deepEqual(e.readers(), [BOSS]);
});

test('操作日志：接上、收回权限、清空都有记录，而且不写网址', () => {
  const e = env();
  e.connect(); e.call(DEPLOYER, 'adminSaveCentralUrl', '');
  const logs = e.g.ss.getSheetByName('操作日志').objects().map((x) => x['详情']).join('\n');
  assert.ok(/接上统一权限/.test(logs) && /已移除查看者权限/.test(logs) && /退回自己的管理员名单/.test(logs) && !/CENTRALCENTRAL/.test(logs));
});

test('?id=：只有管理页、格式对才带进网页', () => {
  let t;
  const out = { setTitle: () => out, addMetaTag: () => out };
  const g2 = fakeGoogle();
  g2.stubs.HtmlService = { createTemplateFromFile: () => { t = { evaluate: () => out }; return t; } };
  const { get } = load(g2.stubs);
  g2.setMe(DEPLOYER); get('setup')();
  const open = (me, p) => { g2.setMe(me); get('doGet')({ parameter: p }); return t.openId; };
  assert.equal(open(BOSS, { page: 'admin', id: 'TS2026-001' }), 'TS2026-001');
  assert.equal(open(BOSS, { page: 'admin', id: '"><x' }), '');
  assert.equal(open(T1, { page: 'admin', id: 'TS2026-001' }), '');
  assert.equal(open(BOSS, { id: 'TS2026-001' }), '');
});

test('学会名单：改用前看对照，改用后学会照应用中心、班级照本系统；读不到照用上一次的', () => {
  const e = env(), K = ['组别', '代码', '学会名称', '状态'];
  e.call(BOSS, 'adminBatchUnits', '测试华乐团,学会\n测试旧名,学会');
  const names = (who) => e.call(who || T1, 'getTeacherBootstrap').units.map((u) => u.type[0] + u.name).sort();
  const clear = () => e.g.stubs.CacheService.getScriptCache().remove('clubs:CENTRALCENTRALCENTRAL');
  const before = names();
  assert.equal(e.call(BOSS, 'adminGetLists').clubs.can, false);
  e.connect();
  assert.match(e.call(C1, 'adminGetLists').clubs.error, /还没有「学会」分页/);
  assert.throws(() => e.call(C1, 'adminConnectClubs'), /没有改用/);
  assert.deepEqual(names(), before, '还没按 = 照用自己的');
  e.g.centralClubs = [K, ['A', 'A01', '测试华乐团', '使用中'], ['B', 'B01', '测试新学会', '使用中'], ['C', 'C01', '测试停用会', '停用'], ['A', 'A01', '重复', '使用中']];
  const st = e.call(C1, 'adminGetLists').clubs;
  assert.deepEqual([st.on, st.onlyHere, st.onlyCentral], [false, ['测试旧名'], ['B01 测试新学会']]);
  assert.throws(() => e.call(T1, 'adminConnectClubs'), /只有管理员能用/);
  assert.equal(e.call(C1, 'adminConnectClubs').clubs.on, true);
  assert.deepEqual(names(), ['学测试华乐团', '学测试新学会', '班测试一甲']);
  assert.deepEqual(e.call(C1, 'adminGetLists').units.map((u) => u.code + u.name).sort(), ['A01测试华乐团', 'B01测试新学会', 'C01测试停用会', '测试一甲'], '名单管理有学会编号');
  assert.deepEqual(e.call(C1, 'adminGetLists').units.filter((u) => u.type === '学会').map((u) => u.code), ['A01', 'B01', 'C01'], '照编号排');
  ['adminAddUnit', 'adminRenameUnit', 'adminSetUnitEnabled'].forEach((f) => assert.throws(() => e.call(C1, f, '学会', '测试华乐团', '改'), /应用中心统一管理/, f));
  assert.throws(() => e.call(C1, 'adminBatchUnits', '测试二乙,班级\n某会,学会'), /应用中心统一管理/);
  assert.ok(e.call(C1, 'adminAddUnit', '班级', '测试二乙').units.some((u) => u.name === '测试二乙'), '班级照样可以改');
  assert.ok(e.call(C1, 'adminListComplaints').units.some((u) => u.name === '测试停用会' && !u.enabled));
  assert.ok(e.call(C1, 'adminStats', { includeZero: true }).rows.some((r) => r.name === '测试新学会'));
  e.g.clubReads = 0; names(); names();
  assert.equal(e.g.clubReads, 0, '5 分钟内用快取');
  e.g.centralClubs[2][2] = '测试改了名'; clear();
  assert.ok(names().includes('学测试改了名'));
  const now = names(); e.g.centralClubs = null; clear();
  assert.deepEqual(names(), now, '读不到照用上一次的');
  e.g.centralClubs = [K]; clear();
  assert.deepEqual(names(), now, '读到空的也算读不到');
  e.call(DEPLOYER, 'adminSaveCentralUrl', '');
  assert.ok(names().includes('学测试旧名'), '清空网址就退回自己的');
});
