'use strict';
// 测试工具：把 apps-script/*.gs 全部载入同一个 Node vm 环境（和 Apps Script 一样共用全局），可以换上假的 Apps Script 服务。
// 只用合成资料，不连 Google。

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '..', 'apps-script');

function gsFiles() {
  return fs.readdirSync(SRC).filter((f) => f.endsWith('.gs')).sort();
}

function read(name) {
  return fs.readFileSync(path.join(SRC, name), 'utf8');
}

/** 建立一个载入全部 .gs 的环境。stubs = 假的 Session、PropertiesService… */
function load(stubs) {
  const ctx = vm.createContext(Object.assign({ console: { log() {}, warn() {}, error() {} } }, stubs || {}));
  gsFiles().forEach((f) => vm.runInContext(read(f), ctx, { filename: f }));
  const get = (name) => vm.runInContext(name, ctx);
  return { ctx, get };
}

/** 后端给网页调用的函数：顶层 function、名字不以 _ 结尾。 */
function publicFunctions() {
  const out = [];
  gsFiles().forEach((f) => {
    const re = /^function\s+([A-Za-z][A-Za-z0-9]*[A-Za-z0-9])\s*\(/gm;
    let m;
    const src = read(f);
    while ((m = re.exec(src))) if (!m[1].endsWith('_')) out.push({ name: m[1], file: f });
  });
  return out;
}

/** 假的 Script Properties。 */
function fakeProps(init) {
  const store = Object.assign({}, init || {});
  return {
    getScriptProperties: () => ({
      getProperties: () => Object.assign({}, store),
      getProperty: (k) => (k in store ? store[k] : null),
      setProperty: (k, v) => { store[k] = String(v); },
      setProperties: (o) => { Object.assign(store, o); }
    }),
    _store: store
  };
}

/** 假的 Session：当前使用者 = email，部署者 = deployer。 */
function fakeSession(email, deployer) {
  return {
    getActiveUser: () => ({ getEmail: () => email || '' }),
    getEffectiveUser: () => ({ getEmail: () => deployer || 'deployer@school.test' }),
    getScriptTimeZone: () => 'Asia/Kuala_Lumpur'
  };
}

module.exports = { load, publicFunctions, gsFiles, read, fakeProps, fakeSession, SRC };
