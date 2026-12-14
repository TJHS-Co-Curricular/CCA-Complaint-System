'use strict';
// push.js：版本号、CHANGELOG（本项目格式：「## 未发布」变成新版本）、README 一起改。只算新内容，不改文件、不 push。

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { plan, bump } = require(path.join(__dirname, '..', 'push.js'));

const CFG = "var APP_VERSION = '1.2.3';\nvar APP_DATE = '2026-01-01';";
const README = '# 测试\n\n> 系统版本：**1.2.3**（2026-01-01）。\n';
const CL = '# 更新记录\n\n说明\n\n## 未发布\n\n### 新增\n- 加了测试功能\n\n## 1.2.3 — 2026-01-01（旧的）\n\n### 修正\n- 旧\n';

test('版本号：小 / 中 / 大', () => {
  assert.equal(bump('1.2.3', 'patch'), '1.2.4');
  assert.equal(bump('1.2.3', 'minor'), '1.3.0');
  assert.equal(bump('1.2.3', 'major'), '2.0.0');
});

test('「未发布」写好的内容变成新版本，标题 = 说明；三个文件一起改', () => {
  const p = plan({ config: CFG, changelog: CL, readme: README }, 'minor', '加了测试', '2026-12-14');
  assert.equal(p.to, '1.3.0');
  assert.match(p.config, /APP_VERSION = '1\.3\.0'/);
  assert.match(p.config, /APP_DATE = '2026-12-14'/);
  assert.match(p.readme, /系统版本：\*\*1\.3\.0\*\*（2026-12-14）/);
  assert.equal(p.changelog, '# 更新记录\n\n说明\n\n## 未发布\n\n## 1.3.0 — 2026-12-14（加了测试）\n\n### 新增\n- 加了测试功能\n\n## 1.2.3 — 2026-01-01（旧的）\n\n### 修正\n- 旧\n');
});

test('「未发布」是空的：写一笔「改变」；CRLF 换行保持 CRLF', () => {
  const cl = '# 更新记录\r\n\r\n## 未发布\r\n\r\n## 1.2.3 — 2026-01-01（旧的）\r\n';
  const p = plan({ config: CFG, changelog: cl, readme: README }, 'patch', '修好错字', '2026-12-14');
  assert.equal(p.changelog, '# 更新记录\r\n\r\n## 未发布\r\n\r\n## 1.2.4 — 2026-12-14（修好错字）\r\n\r\n### 改变\r\n- 修好错字\r\n\r\n## 1.2.3 — 2026-01-01（旧的）\r\n');
});

test('找不到「未发布」或 README 版本行：停下来，不乱改', () => {
  assert.throws(() => plan({ config: CFG, changelog: '# 更新记录\n', readme: README }, 'patch', 'x', '2026-12-14'), /未发布/);
  assert.throws(() => plan({ config: CFG, changelog: CL, readme: '# 没有版本行' }, 'patch', 'x', '2026-12-14'), /系统版本/);
});
