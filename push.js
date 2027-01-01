#!/usr/bin/env node
/**
 * push.js —— 发布：跑测试 → 加版本号 → 改 CHANGELOG、README → clasp push → 核对线上版本。中途不会问 YES。
 *
 * 各系统用同一份（维护者定 2027-01-01）：范本在 claude-rules/templates/apps-script/push.js，改了范本就各系统一起换，不要只改一个系统。
 *
 * 用法（在 push.js 所在的文件夹执行）：
 *   node push.js "这次改了什么"          小版本 +1（1.1.1 → 1.1.2），push
 *   node push.js --minor "加了 XX 功能"   中版本 +1（1.1.2 → 1.2.0）
 *   node push.js --major "结构大改"       大版本 +1（1.2.0 → 2.0.0）
 *   node push.js --dry "…"               只试跑：显示会改什么，不改文件、不 push
 *   node push.js --manifest "…"          appsscript.json 完全照本机的（连时区、访问设定）；平常不用
 *   node push.js                          没写说明会问你（直接 Enter = 「小修改」）
 *
 * 会做：
 *   1. 跑 tests/ 的测试，有一项失败就停
 *   2. 读线上的 appsscript.json，跟本机比（见 manifestPlan），没问题才往下
 *   3. Config 的 APP_VERSION +1、APP_DATE 改成今天；README.md 开头的「系统版本」跟着改
 *   4. CHANGELOG.md 加一笔「## 新版本（日期）」+「- 说明」：有「## 未发布」就放在它下面（先写好的「- …」行也搬进来），
 *      没有就放在分隔线「---」下面
 *   5. clasp push，再把线上的程序拉到临时文件夹核对版本号：clasp 有时会跳过 push（Skipping push）却不算失败
 *   6. push 失败或被跳过 → 三个文件自动改回原本的样子，版本号不会白白跳号
 *
 * 不会做：更新网页部署、clasp deploy。原因：用指令更新部署时，Google 会用 appsscript.json 里的
 * 访问设定，可能把学校网域的部署改成任何人可用，或让老师认不出身份。
 * 所以部署还是手动：管理部署 › 编辑 › 新版本（有几个部署就每个都要）。永远「编辑」旧部署，不要新建（网址会变）。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const readline = require('readline');

const ROOT = __dirname;
const pick = (...list) => list.find(f => fs.existsSync(path.join(ROOT, f))) || list[0];
/** 程序文件夹：apps-script（CCA-Register 是 src）；版本号在 Config.gs / Config.js / Code.gs */
const APP = pick('apps-script', 'src');
const CONFIG = pick(APP + '/Config.gs', APP + '/Config.js', APP + '/Code.gs');
const CLASP = pick(APP + '/.clasp.json', '.clasp.json');
const F = {
  config: path.join(ROOT, CONFIG),
  changelog: path.join(ROOT, 'CHANGELOG.md'),
  readme: path.join(ROOT, 'README.md')
};
const VER_RE = /(?:var|const|let) APP_VERSION = '([^']+)';/;

function today() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function bump(v, kind) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  if (!m) throw new Error(CONFIG + ' 的 APP_VERSION 不是 x.y.z 格式：' + v);
  let [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (kind === 'major') { a++; b = 0; c = 0; } else if (kind === 'minor') { b++; c = 0; } else c++;
  return a + '.' + b + '.' + c;
}

function ask(q) {
  return new Promise(res => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(q, a => { rl.close(); res(a); });
  });
}

/** 算出三个文件的新内容（纯函数，方便测试） */
function plan(files, kind, message, date) {
  const m = /var APP_VERSION = '([^']+)';/.exec(files.config);
  if (!m) throw new Error(CONFIG + ' 里找不到 APP_VERSION');
  const from = m[1], to = bump(from, kind);
  const config = files.config
    .replace(/var APP_VERSION = '[^']+';/, "var APP_VERSION = '" + to + "';")
    .replace(/var APP_DATE = '[^']+';/, "var APP_DATE = '" + date + "';");

  const clean = list => list.map(s => s.trim()).filter(Boolean);
  const block = list => '## ' + to + '（' + date + '）\n\n' + list.map(s => '- ' + s.replace(/^[-•*]\s*/, '')).join('\n') + '\n\n';
  const lines = clean(String(message).split(/\r?\n/));
  const crlf = /\r\n/.test(files.changelog);           // Windows / git 可能把换行改成 CRLF
  const cl = files.changelog.replace(/\r\n/g, '\n');
  const head = '## 未发布\n', mark = '\n---\n\n';
  const un = cl.indexOf(head), at = cl.indexOf(mark);
  let changelog;
  if (un >= 0) {
    const start = un + head.length, next = cl.indexOf('\n## ', start), end = next < 0 ? cl.length : next + 1;
    const written = clean(cl.slice(start, end).split('\n')).filter(s => !/^###\s/.test(s) && s !== '---');
    changelog = cl.slice(0, start) + '\n' + block(written.length ? written : lines) + cl.slice(end);
  } else if (at >= 0) {
    changelog = cl.slice(0, at + mark.length) + block(lines) + cl.slice(at + mark.length);
  } else throw new Error('CHANGELOG.md 里找不到「## 未发布」或分隔线「---」');
  if (crlf) changelog = changelog.replace(/\n/g, '\r\n');

  const re = /系统版本：\*\*[^*]+\*\*（[^）]*）/;
  if (!re.test(files.readme)) throw new Error('README.md 开头找不到「系统版本：**x.y.z**（日期）」');
  const readme = files.readme.replace(re, '系统版本：**' + to + '**（' + date + '）');
  return { from, to, config, changelog, readme };
}

/**
 * 本机和线上的 appsscript.json 怎么合（纯函数，方便测试）。以前不一样 clasp 就会停下来问 YES，现在由这里决定：
 *   - 时区、网页的访问设定（webapp、executionApi）：照线上的。Google 在「管理部署」改部署时会自己改这几项，push 不该动它们
 *   - 本机新加的权限、服务：照本机的，列出来
 *   - 线上有、本机没有（或内容不同）的其它设定：停下来，免得盖掉
 * 回 { manifest, notes, stops }
 */
function manifestPlan(local, online) {
  const notes = [], stops = [], manifest = JSON.parse(JSON.stringify(local));
  const flat = (o, at, out) => {
    if (Array.isArray(o)) o.forEach(x => { out[at + ' › ' + (x && typeof x === 'object' ? x.userSymbol || x.libraryId || x.serviceId || JSON.stringify(x) : x)] = JSON.stringify(x && typeof x === 'object' ? Object.entries(x).sort() : x); });
    else if (o && typeof o === 'object') Object.keys(o).forEach(k => flat(o[k], at ? at + ' › ' + k : k, out));
    else if (o !== undefined) out[at] = JSON.stringify(o);
    return out;
  };
  ['timeZone', 'webapp', 'executionApi'].forEach(k => {
    const text = o => JSON.stringify(Object.entries(flat(o, k, {})).sort());   // 次序不同不算不同
    const same = text(local[k]) === text(online[k]);
    if (!same && online[k] !== undefined) notes.push(k + ' 照线上的：' + JSON.stringify(online[k]));
    if (online[k] !== undefined) manifest[k] = online[k];
  });
  const a = flat(manifest, '', {}), b = flat(online, '', {});
  Object.keys(a).forEach(k => { if (!(k in b)) notes.push('新加：' + k.replace('oauthScopes', '权限')); });
  Object.keys(b).forEach(k => { if (!(k in a)) stops.push('线上有、本机没有：' + k.replace('oauthScopes', '权限')); else if (a[k] !== b[k]) stops.push('内容不同：' + k + '（本机 ' + a[k] + '，线上 ' + b[k] + '）'); });
  return { manifest, notes, stops };
}

function tmpDir() {
  // 要用完整路径：缩写路径（例如 CHONGZ~1）会被 clasp 当成捷径而拒绝
  return fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'gas-push-')));
}
function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* 删不掉也没关系 */ } }
/** 临时文件夹用的 .clasp.json：程序就放在那个文件夹里，不要 rootDir */
function writeClasp(dir) {
  const c = JSON.parse(fs.readFileSync(path.join(ROOT, CLASP), 'utf8'));
  delete c.rootDir;
  fs.writeFileSync(path.join(dir, '.clasp.json'), JSON.stringify(c));
}

/** 线上现在的版本号和 appsscript.json；读不到回 null。只拉到临时文件夹，不碰本机的程序 */
function readOnline() {
  const dir = tmpDir();
  try {
    writeClasp(dir);
    const r = spawnSync('clasp pull', { cwd: dir, stdio: 'ignore', shell: true, timeout: 90000 });
    const mf = path.join(dir, 'appsscript.json');
    if (r.status !== 0 || !fs.existsSync(mf)) return null;
    let version = null;
    for (const n of fs.readdirSync(dir).filter(x => /\.(js|gs)$/.test(x))) {
      const m = VER_RE.exec(fs.readFileSync(path.join(dir, n), 'utf8'));
      if (m) { version = m[1]; break; }
    }
    return { version, manifest: JSON.parse(fs.readFileSync(mf, 'utf8')) };
  } catch (e) {
    return null;
  } finally { rmDir(dir); }
}

/** --force：appsscript.json 已经由 manifestPlan 检查过，不用 clasp 再问。manifest 有调整就从临时文件夹推，本机的文件不动 */
function claspPush(manifest) {
  const opt = { stdio: 'inherit', shell: true };
  if (!manifest) return spawnSync('clasp push --force', Object.assign({ cwd: path.dirname(path.join(ROOT, CLASP)) }, opt)).status === 0;
  const dir = tmpDir();
  try {
    fs.cpSync(path.join(ROOT, APP), dir, { recursive: true });
    const ig = path.join(ROOT, '.claspignore');
    if (fs.existsSync(ig)) fs.copyFileSync(ig, path.join(dir, '.claspignore'));
    writeClasp(dir);
    fs.writeFileSync(path.join(dir, 'appsscript.json'), JSON.stringify(manifest, null, 2) + '\n');
    return spawnSync('clasp push --force', Object.assign({ cwd: dir }, opt)).status === 0;
  } finally { rmDir(dir); }
}

function stop(text) { console.error('\n✘ ' + text); process.exit(1); }

async function main() {
  const args = process.argv.slice(2);
  const known = ['--major', '--minor', '--dry', '--manifest'];
  const odd = args.filter(a => a.startsWith('--') && !known.includes(a));
  if (odd.length) stop('不认得 ' + odd.join('、') + '。可以用：' + known.join('、'));
  const kind = args.includes('--major') ? 'major' : args.includes('--minor') ? 'minor' : 'patch';
  const dry = args.includes('--dry');
  let message = args.filter(a => !a.startsWith('--')).join('\n').trim();
  if (!fs.existsSync(path.join(ROOT, CLASP))) stop('找不到 ' + CLASP + '（里面是 Apps Script 的 scriptId），没有 push。');

  const orig = {};
  for (const k of Object.keys(F)) orig[k] = fs.readFileSync(F[k], 'utf8');
  if (!message) message = (await ask('这次改了什么？（直接 Enter = 小修改）：')).trim() || '小修改';
  const p = plan(orig, kind, message, today());
  console.log('\n版本：' + p.from + ' → ' + p.to);
  console.log('说明：' + message.replace(/\n/g, '；'));

  for (const f of ['run_tests.js', 'run_sheet_flow.js'].filter(x => fs.existsSync(path.join(ROOT, 'tests', x)))) {
    const t = spawnSync(process.execPath, [path.join(ROOT, 'tests', f)], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (t.status !== 0) { console.error(String(t.stdout).slice(-4000) + String(t.stderr).slice(-2000)); stop('测试没有全部通过（tests/' + f + '），没有 push。修好再执行一次。'); }
  }
  console.log('✔ 测试全部通过');

  const online = readOnline();
  if (!online) stop('读不到线上的程序，没有 push，文件没有改。请检查网络；或执行 clasp login 用系统账号重新登入。');
  const mp = manifestPlan(JSON.parse(fs.readFileSync(path.join(ROOT, APP, 'appsscript.json'), 'utf8')), online.manifest);
  const asLocal = args.includes('--manifest');
  if (asLocal) console.log('appsscript.json 完全照本机的（--manifest）');
  else {
    mp.notes.forEach(s => console.log('・ appsscript.json ' + s));
    if (mp.stops.length) stop('appsscript.json 和线上不同，没有 push：\n  ' + mp.stops.join('\n  ') + '\n请把这个画面发给维护的人。确定要照本机的，才加 --manifest 再执行一次。');
  }
  if (dry) { console.log('\n（试跑，没有改文件、没有 push）'); return; }

  fs.writeFileSync(F.config, p.config, 'utf8');
  fs.writeFileSync(F.changelog, p.changelog, 'utf8');
  fs.writeFileSync(F.readme, p.readme, 'utf8');
  const undo = () => { for (const k of Object.keys(F)) fs.writeFileSync(F[k], orig[k], 'utf8'); };

  console.log('\n执行 clasp push …\n');
  let ok = false;
  try { ok = claspPush(asLocal || !mp.notes.some(s => / 照线上的：/.test(s)) ? null : mp.manifest); } catch (e) { console.error(e.message); }
  if (!ok) { undo(); stop('clasp push 失败，版本号已改回 ' + p.from + '。修好问题再执行一次。'); }

  console.log('\n核对线上版本 …');
  const now = readOnline();
  if (!now || !now.version) {
    // 不知道有没有上去：不能改回旧版本号，否则可能跟线上对不起来
    console.error('\n[注意] clasp 没有报错，但没办法确认线上版本（可能是网络问题）。本机版本号保留 ' + p.to + '。');
    console.error('请打开 Apps Script 编辑器看 ' + path.basename(CONFIG) + ' 的 APP_VERSION：是 ' + p.to + ' 就成功了；不是的话把这个画面发给维护的人。');
    process.exit(1);
  }
  if (now.version !== p.to) { undo(); stop('没有 push 上去：线上还是 ' + now.version + '。本机版本号已改回 ' + p.from + '。请再执行一次。'); }
  console.log('\n✔ 已 push 版本 ' + p.to + '（已核对线上版本）。');
  console.log('接下来：Apps Script 编辑器 › 部署 › 管理部署 › 每个部署都「编辑 › 新版本」（不要新建部署，网址会变）。');
  console.log('（可以在版本说明写 v' + p.to + '，网页页脚会显示 v' + p.to + '）');
}

if (require.main === module) main().catch(e => { console.error('✘ ' + e.message); process.exit(1); });
module.exports = { plan, bump, manifestPlan };
