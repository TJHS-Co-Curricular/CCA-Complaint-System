'use strict';
// run_tests.js —— 起始包的测试入口：node tests/run_tests.js
// 本项目的测试用 Node 内建的 node --test（tests/*.test.js），这里只是转呼叫它，结果一样。
// 只用合成资料（school.test 邮箱）。全部通过才可以 push。

const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const dir = __dirname;
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.test.js')).sort().map((f) => path.join(dir, f));
const r = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
process.exitCode = r.status === null ? 1 : r.status;
