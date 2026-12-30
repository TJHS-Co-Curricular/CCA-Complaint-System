'use strict';
// preview.js —— 用假资料在本机浏览器看网页（不连 Google）：node tests/preview.js
//   老师页：http://127.0.0.1:15040/          （身份：teacher01@school.test）
//   管理页：http://127.0.0.1:15040/?page=admin （身份：boss@school.test）
//   系统账号（能填统一权限的网址）：加 &as=system@school.test；假的应用中心网址随便填 https://docs.google.com/spreadsheets/d/CENTRALCENTRALCENTRAL/edit
//   模拟慢网络：网址加 ?delay=2000（每个后端请求慢 2 秒），看提交的进度；加 &fail=submitComplaint 模拟某一步失败
// 后端是真的 apps-script/*.gs，Sheet / Drive 是 tests/fake-google.js 的假服务，资料全是合成的，关掉就消失。
// 只开放本机（127.0.0.1）。

const http = require('http');
const { load } = require('./load');
const { fakeGoogle, DEPLOYER } = require('./fake-google');
const { render } = require('./render');

const PORT = Number(process.env.PREVIEW_PORT) || 15040;
const BOSS = 'boss@school.test';
const T1 = 'teacher01@school.test';
// 1x1 的 JPEG（预览用的照片）
const JPEG = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

// 假的学校通讯录：用 ?as=teacher05@school.test 打开，看「从通讯录带出姓名」（名单上没有这个人）
const g = fakeGoogle({ directory: { 'teacher05@school.test': 'Test Teacher Five' } });
const { get } = load(Object.assign({}, g.stubs, { console }));
g.central = [['邮箱', '姓名', '状态', '备注', 'portal', 'complaint'], [BOSS, '测试主任', '使用中', '', '', '管理员'], ['off@school.test', '测试停用', '停用', '', '', '管理员']];
// 看年份锁：LOCK=1 node tests/preview.js（接上假的应用中心，今年锁住）
if (process.env.LOCK) g.centralYears = [['年份', '状态', '操作人', '时间', '原因'], [new Date().getFullYear(), '锁住', '', '', '']];
const as = (email, fn) => { g.setMe(email); return fn(); };

/* ---------- 合成资料 ---------- */
as(DEPLOYER, () => get('setup')());
as(BOSS, () => {
  get('adminBatchUnits')('测试一甲,班级\n测试一乙,班级\n测试二甲,班级\n测试学会甲,学会\n测试学会乙,学会');
  get('adminBatchTeachers')(T1 + ',测试老师甲\nteacher02@school.test,测试老师乙');
});
let n = 0;
function seed(email, type, target, content) {
  const t = (++n).toString(16).padStart(32, '0');
  as(email, () => {
    const p = get('uploadTempPhoto')({ token: t, seq: 1, photo: JPEG, thumb: JPEG });
    get('submitComplaint')({ token: t, targetType: type, targetName: target, content, photos: [JSON.parse(JSON.stringify(p))] });
  });
}
seed(T1, '班级', '测试一甲', '午休时间在走廊大声喧哗，劝阻后仍继续。');
seed(T1, '学会', '测试学会甲', '活动结束后课室没有整理，桌椅凌乱。');
seed('teacher02@school.test', '班级', '测试二甲', '课室风扇没关就离开。');
const firstId = 'TS' + new Date().getFullYear() + '-002';
as(BOSS, () => get('adminVoid')(firstId, '重复提交（测试）'));

// 看学会 / 班级改用应用中心：CENTRAL=1（或 LOCK=1）node tests/preview.js
g.centralClubs = [['代码', '学会名称', '状态'], ['A01', '测试学会甲', '使用中'], ['A02', '测试学会丙', '使用中']];
g.centralSet = [['项目', '值'], ['共用格式版本', 1], ['学生资料试算表', 'https://docs.google.com/spreadsheets/d/STUDENTSTUDENTSTUDENT/edit'], ['学生资料更新时间', '1']];
g.students = [['年份', '学号', '姓名', '英文姓名', '班级', '更新时间'], [String(new Date().getFullYear()), 'A00001', '测试甲', '', '测试一甲', ''], [String(new Date().getFullYear()), 'A00002', '测试乙', '', '测试三甲', '']];
if (process.env.LOCK || process.env.CENTRAL) as(DEPLOYER, () => get('adminSaveCentralUrl')('https://docs.google.com/spreadsheets/d/CENTRALCENTRALCENTRAL/edit'));

/* ---------- 网页 ---------- */
const STUB = `<script>
/* 预览用：把 google.script.run 转给本机的假后端 */
window.google = { script: { run: (function make(ok, bad) {
  return new Proxy({}, { get: function (_, fn) {
    if (fn === 'withSuccessHandler') return function (f) { return make(f, bad); };
    if (fn === 'withFailureHandler') return function (f) { return make(ok, f); };
    return function () {
      var args = Array.prototype.slice.call(arguments);
      fetch('/run' + location.search, { method: 'POST', body: JSON.stringify({ fn: fn, args: args }) })
        .then(function (r) { return r.json(); })
        .then(function (r) { if (r.error) (bad || console.error)(new Error(r.error)); else ok && ok(r.result); })
        .catch(function (e) { (bad || console.error)(e); });
    };
  } });
})() } };
</script>`;

// 和 Main.gs 的 addMetaTag('viewport', …) 一样，手机宽度才会用手机的排版
const VIEWPORT = '<meta name="viewport" content="width=device-width, initial-scale=1">\n';

function page(query) {
  const admin = query.get('page') === 'admin';
  const user = query.get('as') || (admin ? BOSS : T1);
  let file = admin ? 'PageAdmin.html' : 'PageTeacher.html';
  let message = '';
  try { as(user, () => get('ctx_')()); } catch (e) { file = 'PageNoAccess.html'; message = e.message; }
  if (admin && file !== 'PageNoAccess.html' && !as(user, () => get('isAdmin_')(user))) { file = 'PageNoAccess.html'; message = get('ADMIN_ONLY_MSG'); }
  const noAccess = file === 'PageNoAccess.html';
  const view = noAccess ? 'noaccess' : admin ? 'admin' : 'teacher';
  const isAdmin = !noAccess && as(user, () => get('isAdmin_')(user));
  return render(file, { appUrl: '/', message, appVersion: get('APP_VERSION'), year: new Date().getFullYear(),
    me: as(user, () => get('userLabel_')(user)), isAdmin, tab: get('pageTab_')(view, query.get('tab')), openId: view === 'admin' ? query.get('id') || '' : '' }).replace('</head>', VIEWPORT + STUB + '</head>');
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'POST' && url.pathname === '/run') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const admin = url.searchParams.get('page') === 'admin';
      const user = url.searchParams.get('as') || (admin ? BOSS : T1);
      let out;
      const delay = Math.min(Number(url.searchParams.get('delay')) || 0, 20000);
      const fail = url.searchParams.get('fail');
      try {
        const { fn, args } = JSON.parse(body);
        if (!/^[A-Za-z]+$/.test(fn)) throw new Error('不接受的函数名');   // 和 Apps Script 一样：_ 结尾的叫不到
        if (fail && fn === fail) throw new Error('（预览模拟）' + fn + ' 失败');
        out = { result: JSON.parse(JSON.stringify(as(user, () => get(fn)(...args)) ?? null)) };
      } catch (e) { out = { error: e.message }; }
      setTimeout(() => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify(out));
      }, delay);
    });
    return;
  }
  if (url.pathname !== '/') { res.statusCode = 404; res.end('404'); return; }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(page(url.searchParams));
}).listen(PORT, '127.0.0.1', () => console.log('预览：http://127.0.0.1:' + PORT + '/  （管理页加 ?page=admin）'));
