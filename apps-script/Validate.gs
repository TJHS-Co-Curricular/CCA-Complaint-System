/**
 * Validate.gs — 纯函数：常量、输入检查、编号、撤回期限、暂存记录核对、CSV 转义、批量贴上解析。
 * 这里不调用任何 Apps Script 服务（SpreadsheetApp、DriveApp…），所以可以在 Node 里测试（见 tests/）。
 */

const STATUS = { VALID: '有效', WITHDRAWN: '已撤回', VOID: '已作废' };
const TARGET_TYPES = ['班级', '学会'];

const LIMITS = {
  CONTENT: 2000,        // 投诉事项
  NAME: 50,             // 姓名
  NOTE: 1000,           // 内部备注
  REASON: 500,          // 作废原因
  UNIT: 50,             // 班级/学会名称
  PHOTO_B64: 4 * 1024 * 1024,   // 一张压缩后的照片（base64 字数），约 3 MB
  THUMB_B64: 400 * 1024,        // 一张缩图（base64 字数）
  BATCH_LINES: 1000,    // 批量贴上最多几行
  PHOTO_HARD_MAX: 10,   // MAX_PHOTOS 的上限
  WITHDRAW_HARD_MAX: 60,
  THUMBS_PER_CALL: 30   // 一次最多取几则投诉的缩图
};

const TOKEN_RE = /^[a-f0-9]{32}$/;
const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
const BLOCKED_MSG = '本系统仅供教师使用。';
const DAY_MS = 24 * 60 * 60 * 1000;
const TEMP_KEEP_MS = DAY_MS;   // 暂存照片超过 24 小时没定稿，清理时放进回收站

/** 给使用者看的错误（中文，说明下一步）。 */
function userError_(msg) {
  const e = new Error(msg);
  e.name = 'UserError';
  return e;
}

/** 清理文字：统一换行、去掉控制字符、去头尾空白，检查必填和长度。 */
function cleanText_(value, max, label, required) {
  let s = value == null ? '' : String(value);
  s = s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (required && !s) throw userError_(label + '不能空白。');
  if (s.length > max) throw userError_(label + '太长了（最多 ' + max + ' 字，现在 ' + s.length + ' 字）。');
  return s;
}

function normEmail_(v) {
  return String(v == null ? '' : v).trim().toLowerCase();
}

function isValidEmail_(v) {
  return EMAIL_RE.test(String(v || ''));
}

/** 比对名称时忽略空格和大小写。 */
function normKey_(v) {
  return String(v == null ? '' : v).replace(/\s+/g, '').toLowerCase();
}

function unitKey_(type, name) {
  return normKey_(type) + '|' + normKey_(name);
}

/** 检查 BLOCKED_EMAIL_REGEX 写得对不对。空白 = 不挡任何人。写错就抛出中文错误。 */
function compileBlockedRegex_(pattern) {
  const p = String(pattern == null ? '' : pattern).trim();
  if (!p) return null;
  if (p.length > 200) throw userError_('BLOCKED_EMAIL_REGEX 太长（最多 200 字）。');
  try {
    return new RegExp(p, 'i');
  } catch (e) {
    throw userError_('BLOCKED_EMAIL_REGEX 写法不对：' + e.message);
  }
}

/** 这个邮箱是不是被挡的账号（不分大小写）。正则写错时退回默认值，不会让所有人都进不来。 */
function isBlockedEmail_(email, pattern, fallbackPattern) {
  const e = normEmail_(email);
  if (!e) return false;
  let re;
  try {
    re = compileBlockedRegex_(pattern);
  } catch (err) {
    re = fallbackPattern ? compileBlockedRegex_(fallbackPattern) : null;
  }
  return re ? re.test(e) : false;
}

/** 编号：TS2026-001。超过 999 时照写 4 位数。 */
function formatId_(prefix, year, seq) {
  const n = String(seq);
  return String(prefix) + String(year) + '-' + (n.length < 3 ? ('000' + n).slice(-3) : n);
}

/** 从编号取出流水号（最后一个 - 后面的数字），取不到回传 0。 */
function parseIdSeq_(id) {
  const m = /-(\d+)$/.exec(String(id || ''));
  return m ? parseInt(m[1], 10) : 0;
}

/** 下一个流水号 = max(计数器, 表里同一年最大的流水号) + 1。 */
function nextSeq_(storedSeq, existingIds) {
  let max = parseInt(storedSeq, 10) || 0;
  (existingIds || []).forEach(function (id) {
    const s = parseIdSeq_(id);
    if (s > max) max = s;
  });
  return max + 1;
}

/** 撤回截止时间（毫秒）。days = 0 表示不能撤回，回传 0。 */
function withdrawDeadline_(submittedMs, days) {
  const d = parseInt(days, 10) || 0;
  if (d <= 0 || !submittedMs) return 0;
  return submittedMs + d * DAY_MS;
}

/** 老师现在可不可以撤回：状态有效，而且还在期限内。 */
function canWithdraw_(submittedMs, nowMs, days, status) {
  if (status !== STATUS.VALID) return false;
  const dl = withdrawDeadline_(submittedMs, days);
  return dl > 0 && nowMs <= dl;
}

/**
 * 打的日期 → 2027-01-05：认得 05.01.2027、5.1.2027、5/1/2027、2027-01-05（日在前，维护者定 2026-12-30）。
 * 空白回 ''；写法不对、没有这一天（31.02.2027）回 null。网页的 App.dateIn 是同一个写法。
 */
function dateIn_(s) {
  s = String(s == null ? '' : s).trim();
  if (!s) return '';
  let m = /^(\d{1,2})[.\/](\d{1,2})[.\/](\d{4})$/.exec(s), y, mo, d;
  if (m) { y = +m[3]; mo = +m[2]; d = +m[1]; }
  else {
    m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return null;
    y = +m[1]; mo = +m[2]; d = +m[3];
  }
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + d).slice(-2);
}

/* ---------- 暂存照片的记录（写在 Drive 文件的 description） ---------- */

function makeTempDescriptor_(email, token, kind, seq, atMs) {
  return JSON.stringify({ app: 'cca-complaint', u: normEmail_(email), t: token, k: kind, s: seq, at: atMs });
}

function parseTempDescriptor_(desc) {
  try {
    const o = JSON.parse(String(desc || ''));
    if (!o || o.app !== 'cca-complaint' || !o.u || !TOKEN_RE.test(o.t || '') ||
        (o.k !== 'photo' && o.k !== 'thumb') || typeof o.at !== 'number') return null;
    return o;
  } catch (e) {
    return null;
  }
}

/** 核对暂存文件是不是「这个使用者、这一批、这一种」。合格回传 null，不合格回传原因。 */
function checkTempDescriptor_(desc, email, token, kind) {
  const o = parseTempDescriptor_(desc);
  if (!o) return '不是本系统的暂存照片';
  if (o.u !== normEmail_(email)) return '照片不是你上传的';
  if (o.t !== token) return '照片不属于这一次提交';
  if (o.k !== kind) return '照片种类不对';
  return null;
}

/** 暂存记录过期了没有（清理用）。记录看不懂的回传 false（不动它）。 */
function isTempExpired_(desc, nowMs) {
  const o = parseTempDescriptor_(desc);
  return !!o && nowMs - o.at > TEMP_KEEP_MS;
}

/** base64 解出来是不是 JPEG（开头 FF D8 FF）。bytes 是数字数组（Apps Script 的 byte 是 -128~127）。 */
function isJpegBytes_(bytes) {
  if (!bytes || bytes.length < 4) return false;
  const b = function (i) { return bytes[i] & 0xff; };
  return b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff;
}

/** 去掉 dataURL 前缀，只留 base64。只接受 JPEG。 */
function stripJpegDataUrl_(s) {
  const str = String(s || '');
  const m = /^data:([^;,]+);base64,/.exec(str);
  if (m) {
    if (m[1] !== 'image/jpeg') throw userError_('只接受 JPEG 照片（网页会自动转换，请重新选择照片）。');
    return str.slice(m[0].length);
  }
  return str;
}

/** 永久删除前，管理员要再打一次编号。对了回传 null，不对回传中文原因。 */
function checkDeleteConfirm_(id, typed) {
  const want = String(id == null ? '' : id).trim();
  if (!want) return '没有指定要删除的编号。';
  if (String(typed == null ? '' : typed).trim().toUpperCase() !== want.toUpperCase()) {
    return '确认编号打得不对（要打 ' + want + '），没有删除。';
  }
  return null;
}

/* ---------- 文件夹 / 文件名 ---------- */

/** Drive 文件夹、文件名里不要出现 / \ : * ? " < > | 等符号。 */
function safeFileName_(s) {
  return String(s || '').replace(/[\\/:*?"<>|#%\u0000-\u001F]/g, '_').replace(/\s+/g, ' ').trim() || '_';
}

function photoFileName_(id, target, seq) {
  return safeFileName_(id + '_' + target + '_' + seq) + '.jpg';
}

/* ---------- CSV ---------- */

/**
 * CSV 的一格：
 * 1. 文字以 = + - @（以及 Tab、回车）开头的，前面加 '，防止 Excel 当成公式执行（公式注入）。
 * 2. 有逗号、引号、换行的，用双引号包起来，引号写两次。
 */
function csvCell_(v) {
  if (v == null) return '';
  if (typeof v === 'number') return String(v);
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",\r\n]/.test(s) || /^\s|\s$/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

/** 整份 CSV：UTF-8 BOM 开头（Excel 打开中文不会乱码），CRLF 换行。 */
function toCsv_(rows) {
  return '﻿' + rows.map(function (r) { return r.map(csvCell_).join(','); }).join('\r\n') + '\r\n';
}

/* ---------- 写进 Sheet 前的保护 ---------- */

/**
 * 文字写进 Sheet 前一律在前面加 '：
 *  - 以 = + - @ 开头的不会被当成公式执行；
 *  - 「2-1」「001」这类不会被自动转成日期或数字。
 * ' 只是 Sheet 的「纯文字」标记，读回来时不含 '。所以 Sheet 的栏位格式要保持「自动」，不要设成「纯文字」。
 */
function sheetSafe_(v) {
  if (typeof v === 'string' && v !== '') return "'" + v;
  return v;
}

/* ---------- 批量贴上 ---------- */

function splitBatchLine_(line) {
  const parts = String(line).split(/[,，\t]/);
  return parts.map(function (p) { return p.trim(); });
}

/** 班级学会批量：一行一个「名称,类型」。回传 { items:[{name,type}], errors:[{line,text,reason}] }。 */
function parseUnitBatch_(text) {
  const lines = String(text || '').split(/\r\n?|\n/);
  const items = [], errors = [], seen = {};
  if (lines.length > LIMITS.BATCH_LINES) throw userError_('一次最多贴 ' + LIMITS.BATCH_LINES + ' 行。');
  lines.forEach(function (raw, i) {
    const line = raw.trim();
    if (!line) return;
    const p = splitBatchLine_(line);
    const name = p[0] || '', type = p[1] || '';
    let reason = '';
    if (p.length < 2) reason = '格式要写「名称,类型」';
    else if (!name) reason = '名称空白';
    else if (name.length > LIMITS.UNIT) reason = '名称太长';
    else if (TARGET_TYPES.indexOf(type) < 0) reason = '类型只能是「班级」或「学会」';
    else if (seen[unitKey_(type, name)]) reason = '和前面的行重复';
    if (reason) { errors.push({ line: i + 1, text: line, reason: reason }); return; }
    seen[unitKey_(type, name)] = true;
    items.push({ name: name, type: type });
  });
  return { items: items, errors: errors };
}

/** 教师批量：一行一个「邮箱」或「邮箱,姓名」（姓名只在通讯录查不到时用）。被挡的账号（blockedPattern）列为错误。 */
function parseTeacherBatch_(text, blockedPattern, fallbackPattern) {
  const lines = String(text || '').split(/\r\n?|\n/);
  const items = [], errors = [], seen = {};
  if (lines.length > LIMITS.BATCH_LINES) throw userError_('一次最多贴 ' + LIMITS.BATCH_LINES + ' 行。');
  lines.forEach(function (raw, i) {
    const line = raw.trim();
    if (!line) return;
    const p = splitBatchLine_(line);
    // 姓名可以不写：储存时从通讯录取，通讯录查不到才用这里写的（lang-apps-script 第 8 节，维护者定 2026-12-18）
    const email = normEmail_(p[0]), name = p[1] || '';
    let reason = '';
    if (!isValidEmail_(email)) reason = '邮箱格式不对';
    else if (name.length > LIMITS.NAME) reason = '姓名太长';
    else if (isBlockedEmail_(email, blockedPattern, fallbackPattern)) reason = '这个账号被 BLOCKED_EMAIL_REGEX 挡住，不能加进教师名单';
    else if (seen[email]) reason = '和前面的行重复';
    if (reason) { errors.push({ line: i + 1, text: line, reason: reason }); return; }
    seen[email] = true;
    items.push({ email: email, name: name, line: i + 1, text: line });
  });
  return { items: items, errors: errors };
}

/* ---------- 系统设定 ---------- */

const SETTINGS_DEF = [
  { key: 'ROOT_FOLDER_ID', label: '照片根文件夹 ID', type: 'driveId', def: '', ownerOnly: true },   // 只有系统账号能改：填错照片、资料会存到别处（维护者定 2026-12-31）
  { key: 'SPREADSHEET_ID', label: '数据库 Sheet ID', type: 'driveId', def: '', ownerOnly: true },
  { key: 'MAX_PHOTOS', label: '每则最多几张照片', type: 'int', min: 1, max: LIMITS.PHOTO_HARD_MAX, def: '3' },
  { key: 'MIN_PHOTOS', label: '每则至少几张照片', type: 'int', min: 1, max: LIMITS.PHOTO_HARD_MAX, def: '1' },
  { key: 'WITHDRAW_DAYS', label: '提交后几天内可以撤回（0 = 不能撤回）', type: 'int', min: 0, max: LIMITS.WITHDRAW_HARD_MAX, def: '3' },
  { key: 'SUBMISSION_OPEN', label: '开放提交', type: 'bool', def: 'yes' },
  { key: 'ID_PREFIX', label: '编号前缀', type: 'prefix', def: 'TS' },
  { key: 'BLOCKED_EMAIL_REGEX', label: '挡住的账号（正则表达式）', type: 'regex', def: '^a\\d+@' }
];

function parseBool_(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (['yes', 'true', '1', 'on', '是'].indexOf(s) >= 0) return true;
  if (['no', 'false', '0', 'off', '否'].indexOf(s) >= 0) return false;
  return null;
}

/**
 * 把 Script Properties 的原始文字变成设置值；缺的、写错的用默认值。
 * 回传 { values, warnings }。
 */
function normalizeSettings_(raw) {
  const values = {}, warnings = [];
  SETTINGS_DEF.forEach(function (d) {
    const has = raw && raw[d.key] != null && String(raw[d.key]).trim() !== '';
    const v = has ? String(raw[d.key]).trim() : d.def;
    if (d.type === 'int') {
      const n = parseInt(v, 10);
      if (!/^\d+$/.test(v) || n < d.min || n > d.max) {
        warnings.push(d.key + ' 写错（' + v + '），改用默认值 ' + d.def);
        values[d.key] = parseInt(d.def, 10);
      } else values[d.key] = n;
    } else if (d.type === 'bool') {
      const b = parseBool_(v);
      if (b === null) { warnings.push(d.key + ' 写错（' + v + '），改用默认值 ' + d.def); values[d.key] = parseBool_(d.def); }
      else values[d.key] = b;
    } else if (d.type === 'regex') {
      // 空白是合法的（= 不挡任何人），所以这里用原始值，不套默认值
      const r = raw && raw[d.key] != null ? String(raw[d.key]).trim() : d.def;
      try { compileBlockedRegex_(r); values[d.key] = r; }
      catch (e) { warnings.push(d.key + ' 写错，改用默认值 ' + d.def); values[d.key] = d.def; }
    } else if (d.type === 'prefix') {
      values[d.key] = /^[A-Za-z]{1,6}$/.test(v) ? v.toUpperCase() : d.def;
      if (values[d.key] !== v.toUpperCase()) warnings.push(d.key + ' 写错（' + v + '），改用默认值 ' + d.def);
    } else {
      values[d.key] = v;
    }
  });
  if (values.MIN_PHOTOS > values.MAX_PHOTOS) {
    warnings.push('MIN_PHOTOS 比 MAX_PHOTOS 大，暂时把 MIN_PHOTOS 当成 ' + values.MAX_PHOTOS);
    values.MIN_PHOTOS = values.MAX_PHOTOS;
  }
  return { values: values, warnings: warnings };
}

/**
 * 检查管理员在「系统设定」页送来的值（不含 Drive 检查）。
 * 回传 { values:{key: 要保存的文字}, errors:[中文] }。
 */
function validateSettingsInput_(input) {
  const values = {}, errors = [];
  SETTINGS_DEF.forEach(function (d) {
    const v = input && input[d.key] != null ? String(input[d.key]).trim() : '';
    if (d.type === 'driveId') {
      if (!/^[A-Za-z0-9_-]{10,100}$/.test(v)) errors.push(d.label + '：格式不对（应该是一串英文、数字、- 或 _）');
      else values[d.key] = v;
    } else if (d.type === 'int') {
      const n = parseInt(v, 10);
      if (!/^\d+$/.test(v) || n < d.min || n > d.max) errors.push(d.label + '：要填 ' + d.min + ' 到 ' + d.max + ' 的整数');
      else values[d.key] = String(n);
    } else if (d.type === 'bool') {
      const b = parseBool_(v);
      if (b === null) errors.push(d.label + '：只能填 yes 或 no');
      else values[d.key] = b ? 'yes' : 'no';
    } else if (d.type === 'prefix') {
      if (!/^[A-Za-z]{1,6}$/.test(v)) errors.push(d.label + '：只能是 1 到 6 个英文字母');
      else values[d.key] = v.toUpperCase();
    } else if (d.type === 'regex') {
      try { compileBlockedRegex_(v); values[d.key] = v; }
      catch (e) { errors.push(d.label + '：' + e.message); }
    }
  });
  if (values.MIN_PHOTOS && values.MAX_PHOTOS && parseInt(values.MIN_PHOTOS, 10) > parseInt(values.MAX_PHOTOS, 10)) {
    errors.push('「至少几张」不能比「最多几张」多');
  }
  return { values: values, errors: errors };
}

/* ======================= 学校通讯录的姓名（维护者定 2026-12-17） ======================= */

const NAME_SOURCE = { SELF: '自填', DIRECTORY: 'Google通讯录' };

/**
 * 从 People API searchDirectoryPeople 的回复里，找出「邮箱完全一样」那个人的显示名称。
 * 找不到、名字空白 → ''。名字太长就截到 LIMITS.NAME 字（老师还可以自己改）。
 */
function directoryNameFrom_(resp, email) {
  const want = normEmail_(email);
  const people = (resp && resp.people) || [];
  for (let i = 0; i < people.length; i++) {
    const p = people[i] || {};
    const mails = (p.emailAddresses || []).map(function (m) { return normEmail_(m && m.value); });
    if (mails.indexOf(want) < 0) continue;
    const names = p.names || [];
    const n = names.filter(function (x) { return x && x.metadata && x.metadata.primary; })[0] || names[0];
    const s = n ? String(n.displayName || [n.givenName, n.familyName].filter(Boolean).join(' ') || '')
      .replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim() : '';
    return s.slice(0, LIMITS.NAME);
  }
  return '';
}

/** 页脚「登入者：」的字：姓名(电邮)，半角括号、中间不空格；没有姓名只显示电邮（lang-apps-script 第 8 节）。 */
function userLabelFrom_(name, email) {
  const e = normEmail_(email);
  if (!e) return '';
  const n = String(name || '').trim();
  return n ? n + '(' + e + ')' : e;
}
