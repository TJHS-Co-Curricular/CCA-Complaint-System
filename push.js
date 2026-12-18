#!/usr/bin/env node
/**
 * push.js —— 发布：跑测试 → 加版本号 → 改 CHANGELOG、README → clasp push → 核对线上版本
 *
 * 用法（在项目根目录执行；改自 claude-rules/templates/apps-script 的 push.js）：
 *   node push.js "一句话标题"            小版本 +1（1.2.0 → 1.2.1），push
 *   node push.js --minor "加了 XX 功能"   中版本 +1（1.2.1 → 1.3.0）
 *   node push.js --major "结构大改"       大版本 +1（1.3.0 → 2.0.0）
 *   node push.js --manifest "…"          连 appsscript.json（权限）一起换，不再问；先确认它没有改错才用
 *   node push.js --dry "…"               只试跑：显示会改什么，不改文件、不 push
 *   node push.js                          没写标题会问你（直接 Enter = 「小修改」）
 *
 * 会做：
 *   1. 跑全部测试（node tests/run_tests.js），有一项失败就停
 *   2. Config.gs 的 APP_VERSION +1、APP_DATE 改成今天
 *   3. CHANGELOG.md：在「## 未发布」下面加一笔「## 新版本（日期）」+ 一行一行「- 说明」，不分「### 新增 / 改变」
 *      （lang-apps-script 第 4 节、全局 30 的 Apps Script 例外，维护者定 2026-12-17）；
 *      「未发布」下面先写好的「- …」行也搬进这一笔（「### …」分类标题拿掉），没写就用这次的说明
 *   4. README.md 开头的「系统版本」跟着改
 *   5. 在 apps-script 文件夹执行 clasp push
 *   6. 把线上的程序拉到临时文件夹，核对版本号：clasp 有时会跳过 push（Skipping push）却不算失败
 *   7. push 失败或被跳过 → 三个文件自动改回原本的样子，版本号不会白白跳号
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
const APP_DIR = path.join(ROOT, 'apps-script');
const F = {
  config: path.join(APP_DIR, 'Config.gs'),
  changelog: path.join(ROOT, 'CHANGELOG.md'),
  readme: path.join(ROOT, 'README.md')
};

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function bump(v, kind) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  if (!m) throw new Error('Config.gs 的 APP_VERSION 不是 x.y.z 格式：' + v);
  let [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (kind === 'major') { a++; b = 0; c = 0; } else if (kind === 'minor') { b++; c = 0; } else c++;
  return a + '.' + b + '.' + c;
}

function ask(q) {
  return new Promise((res) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(q, (a) => { rl.close(); res(a); });
  });
}

/** 算出三个文件的新内容（纯函数，方便测试） */
function plan(files, kind, message, date) {
  const m = /var APP_VERSION = '([^']+)';/.exec(files.config);
  if (!m) throw new Error('Config.gs 里找不到 APP_VERSION');
  const from = m[1], to = bump(from, kind);
  const config = files.config
    .replace(/var APP_VERSION = '[^']+';/, "var APP_VERSION = '" + to + "';")
    .replace(/var APP_DATE = '[^']+';/, "var APP_DATE = '" + date + "';");

  const lines = String(message).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const title = lines[0] || '小修改';
  const crlf = /\r\n/.test(files.changelog);           // Windows / git 可能把换行改成 CRLF
  const cl = files.changelog.replace(/\r\n/g, '\n');
  const head = '## 未发布\n';
  const at = cl.indexOf(head);
  if (at < 0) throw new Error('CHANGELOG.md 里找不到「## 未发布」');
  const bodyStart = at + head.length;
  const next = cl.indexOf('\n## ', bodyStart);
  const bodyEnd = next < 0 ? cl.length : next + 1;
  const written = cl.slice(bodyStart, bodyEnd).split('\n').map((s) => s.trim()).filter((s) => s && !/^###\s/.test(s));
  const items = (written.length ? written : lines).map((s) => '- ' + s.replace(/^[-•*]\s*/, ''));
  let changelog = cl.slice(0, bodyStart) + '\n## ' + to + '（' + date + '）\n\n' + items.join('\n') + '\n\n' + cl.slice(bodyEnd);
  if (crlf) changelog = changelog.replace(/\n/g, '\r\n');

  const re = /系统版本：\*\*[^*]+\*\*（[^）]*）/;
  if (!re.test(files.readme)) throw new Error('README.md 开头找不到「系统版本：**x.y.z**（日期）」');
  const readme = files.readme.replace(re, '系统版本：**' + to + '**（' + date + '）');
  return { from, to, title, config, changelog, readme };
}

/** 线上现在的版本号；查不到回传 null。只拉到临时文件夹，不碰本机的程序 */
function onlineVersion() {
  let dir = null;
  try {
    // 要用完整路径：缩写路径（例如 CHONGZ~1）会被 clasp 当成捷径而拒绝
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'gas-push-')));
    fs.copyFileSync(path.join(APP_DIR, '.clasp.json'), path.join(dir, '.clasp.json'));
    const r = spawnSync('clasp pull', { cwd: dir, stdio: 'ignore', shell: true, timeout: 90000 });
    if (r.status !== 0) return null;
    // 版本号以前放在 Version.gs（const），现在放 Config.gs（var）：线上所有程序文件都找一遍
    for (const n of fs.readdirSync(dir).filter((x) => /\.(js|gs)$/.test(x))) {
      const m = /(?:var|const|let) APP_VERSION = '([^']+)';/.exec(fs.readFileSync(path.join(dir, n), 'utf8'));
      if (m) return m[1];
    }
    return null;
  } catch (e) {
    return null;
  } finally {
    if (dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* 临时文件夹删不掉也没关系 */ } }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const kind = args.includes('--major') ? 'major' : args.includes('--minor') ? 'minor' : 'patch';
  const dry = args.includes('--dry');
  let message = args.filter((a) => !a.startsWith('--')).join('\n').trim();

  if (!fs.existsSync(path.join(APP_DIR, '.clasp.json'))) {
    throw new Error('找不到 apps-script/.clasp.json。请把 apps-script/.clasp.json.example 复制成 .clasp.json，填上 scriptId。');
  }

  console.log('跑测试 …');
  const t = spawnSync(process.execPath, [path.join(ROOT, 'tests', 'run_tests.js')], { stdio: 'pipe', encoding: 'utf8' });
  if (t.status !== 0) {
    console.error(t.stdout + t.stderr);
    console.error('\n✘ 测试没有全部通过，没有 push。修好再执行一次。');
    process.exit(1);
  }
  console.log('✔ 测试全部通过');

  const orig = {};
  for (const k of Object.keys(F)) orig[k] = fs.readFileSync(F[k], 'utf8');

  if (!message) message = (await ask('这次改了什么？一句话标题（直接 Enter = 小修改）：')).trim() || '小修改';
  const p = plan(orig, kind, message, today());

  console.log('\n版本：' + p.from + ' → ' + p.to);
  console.log('标题：' + p.title);
  if (dry) { console.log('\n（试跑，没有改文件、没有 push）'); return; }

  fs.writeFileSync(F.config, p.config, 'utf8');
  fs.writeFileSync(F.changelog, p.changelog, 'utf8');
  fs.writeFileSync(F.readme, p.readme, 'utf8');

  console.log('\n执行 clasp push …\n');
  const r = spawnSync('clasp push' + (args.includes('--manifest') ? ' --force' : ''), { cwd: APP_DIR, stdio: 'inherit', shell: true });
  const undo = () => { for (const k of Object.keys(F)) fs.writeFileSync(F[k], orig[k], 'utf8'); };
  if (r.status !== 0) {
    undo();
    console.error('\n✘ clasp push 失败，版本号已改回 ' + p.from + '。修好问题再执行一次。');
    process.exit(1);
  }
  console.log('\n核对线上版本 …');
  const online = onlineVersion();
  if (online === null) {
    // 不知道有没有上去：不能改回旧版本号，否则可能跟线上对不起来
    console.error('\n[注意] clasp 没有报错，但没办法确认线上版本（可能是网络问题）。本机版本号保留 ' + p.to + '。');
    console.error('请打开 Apps Script 编辑器看 Config.gs 的 APP_VERSION：是 ' + p.to + ' 就成功了；不是的话，在 apps-script 文件夹执行 clasp push 补推一次。');
    process.exit(1);
  }
  if (online !== p.to) {
    undo();
    console.error('\n✘ 没有 push 上去：线上还是 ' + online + '。本机版本号已改回 ' + p.from + '。');
    console.error('如果上面写「Skipping push」：是 appsscript.json 跟线上不同，clasp 想先问你。');
    console.error('请先确认 appsscript.json 没有改错，再执行一次 push.js，看到 Manifest 的问题时回答 y。');
    process.exit(1);
  }
  console.log('\n✔ 已 push 版本 ' + p.to + '（已核对线上版本）。');
  console.log('接下来：Apps Script 编辑器 › 部署 › 管理部署 › 每个部署都「编辑 › 新版本」（不要新建部署，网址会变）。');
  console.log('（可以在版本说明写 v' + p.to + '，网页页脚会显示 v' + p.to + '）');
  console.log('再 git commit（中文讯息）。');
}

if (require.main === module) main().catch((e) => { console.error('✘ ' + e.message); process.exit(1); });
module.exports = { plan, bump, onlineVersion };
