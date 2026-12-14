'use strict';
// 导出 CSV：UTF-8 BOM、引号、防公式注入（以 = + - @ 开头加 '，维护者定 2026-12-14）。

const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load');

const { get } = load();
const cell = get('csvCell_');
const toCsv = get('toCsv_');

test('以 = + - @ 开头的字段前面加 \'', () => {
  assert.equal(cell('=1+1'), "'=1+1");
  assert.equal(cell('+60123'), "'+60123");
  assert.equal(cell('-5'), "'-5");
  assert.equal(cell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(cell('\t=1'), "'\t=1");
  assert.equal(cell('普通文字'), '普通文字');
  assert.equal(cell('a=b'), 'a=b');
});

test('公式注入 + 逗号：先加 \' 再用引号包起来', () => {
  assert.equal(cell('=HYPERLINK("http://x","点我")'), '"\'=HYPERLINK(""http://x"",""点我"")"');
});

test('逗号、引号、换行要用引号包起来', () => {
  assert.equal(cell('a,b'), '"a,b"');
  assert.equal(cell('他说"好"'), '"他说""好"""');
  assert.equal(cell('第一行\n第二行'), '"第一行\n第二行"');
});

test('数字照写；null 变空白', () => {
  assert.equal(cell(3), '3');
  assert.equal(cell(-3), '-3');
  assert.equal(cell(null), '');
});

test('整份 CSV：BOM 开头、CRLF 换行', () => {
  const s = toCsv([['编号', '对象'], ['TS2026-001', '高二理A']]);
  assert.equal(s.charCodeAt(0), 0xfeff);
  assert.equal(s, '﻿编号,对象\r\nTS2026-001,高二理A\r\n');
});
