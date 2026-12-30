/**
 * Db.gs — 把 Google Sheet 当数据库用：工作表定义、按标题行读写、写入锁、时间格式。
 * 所有写入都要放在 withLock_() 里面。
 */

const SHEETS = {
  COMPLAINTS: {
    name: '投诉记录',
    headers: ['编号', '学年', '提交时间', '投诉者邮箱', '投诉者姓名', '对象类型', '对象名称', '投诉事项',
      '照片数', '证据文件夹URL', '状态', '内部备注', '作废原因', '撤回时间', '最后修改人', '最后修改时间']
  },
  PHOTOS: {
    name: '照片',
    headers: ['编号', '序号', 'Drive文件ID', '文件名', '缩图文件ID', '大小KB', '上传时间']
  },
  UNITS: { name: '班级学会', headers: ['名称', '类型', '启用'] },
  TEACHERS: { name: '教师', headers: ['邮箱', '姓名', '来源', '加入时间'] },
  // 状态：空白 = 管理员，「停用」= 不是管理员（不删除，lang-apps-script 第 9 节，维护者定 2026-12-18）。autoAdd 的标题旧表没有时自动补，不用重跑 setup()
  ADMINS: { name: '管理员', headers: ['邮箱', '姓名', '加入时间', '状态', '更新时间'], autoAdd: ['状态', '更新时间'] },
  LOGS: { name: '操作日志', headers: ['时间', '操作者', '动作', '编号', '详情'] }
};

let ssMemo_ = null;
const sheetMemo_ = {};

function ss_() {
  if (ssMemo_) return ssMemo_;
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!id) throw userError_('系统尚未设置数据库（SPREADSHEET_ID）。请联络联课处。');
  try {
    ssMemo_ = SpreadsheetApp.openById(id);
  } catch (e) {
    throw userError_('打不开数据库 Sheet。原因：' + e.message + '。请：管理员检查 SPREADSHEET_ID。');
  }
  return ssMemo_;
}

function sheet_(def) {
  if (sheetMemo_[def.name]) return sheetMemo_[def.name];
  const sh = ss_().getSheetByName(def.name);
  if (!sh) throw userError_('数据库缺少工作表「' + def.name + '」。请：系统账号在试算表选单按一次「初始化 / 修复分页」（没有选单就在编辑器执行 setup()）。');
  sheetMemo_[def.name] = sh;
  return sh;
}

/**
 * 读整张表。回传 { sheet, cols:{标题: 第几栏(0起)}, rows:[{标题: 值, _row: 行号}] }。
 * 按标题名找栏，所以老师在 Sheet 里挪动栏的顺序也不会出错。
 */
function readTable_(def) {
  const sh = sheet_(def);
  const values = sh.getDataRange().getValues();
  const header = (values[0] || []).map(function (h) { return String(h).trim(); });
  const cols = {};
  header.forEach(function (h, i) { if (h && cols[h] == null) cols[h] = i; });
  (def.autoAdd || []).forEach(function (h) {
    if (cols[h] != null) return;   // 只补不改：加在最后一栏后面
    const at = Math.max(header.length, sh.getLastColumn ? sh.getLastColumn() : 0) + 1;
    sh.getRange(1, at).setValue(h);
    cols[h] = at - 1;
    header[at - 1] = h;
    values.forEach(function (line, i) { if (i > 0) line[at - 1] = ''; });
  });
  def.headers.forEach(function (h) {
    if (cols[h] == null) throw userError_('工作表「' + def.name + '」缺少标题「' + h + '」。请：执行一次 setup() 补上。');
  });
  const rows = [];
  for (let r = 1; r < values.length; r++) {
    const line = values[r];
    if (line.every(function (v) { return v === '' || v == null; })) continue;
    const o = { _row: r + 1 };
    def.headers.forEach(function (h) { o[h] = line[cols[h]]; });
    rows.push(o);
  }
  return { sheet: sh, cols: cols, width: header.length, rows: rows };
}

function rowArray_(table, obj) {
  const arr = new Array(table.width).fill('');
  Object.keys(table.cols).forEach(function (h) {
    if (obj[h] !== undefined) arr[table.cols[h]] = sheetSafe_(obj[h]);
  });
  return arr;
}

/** 在表尾加几行（要在锁里面调用）。 */
function appendRows_(table, objs) {
  if (!objs.length) return;
  const data = objs.map(function (o) { return rowArray_(table, o); });
  const start = table.sheet.getLastRow() + 1;
  table.sheet.getRange(start, 1, data.length, table.width).setValues(data);
  data.forEach(function (d, i) {
    const o = Object.assign({}, objs[i], { _row: start + i });
    table.rows.push(o);
  });
}

/** 把一行写回去（obj 必须来自 readTable_，要在锁里面调用）。 */
function updateRow_(table, obj) {
  const current = table.sheet.getRange(obj._row, 1, 1, table.width).getValues()[0];
  Object.keys(table.cols).forEach(function (h) {
    if (obj[h] !== undefined) current[table.cols[h]] = obj[h];
  });
  table.sheet.getRange(obj._row, 1, 1, table.width).setValues([current.map(sheetSafe_)]);
}

/* ---------- 锁 ---------- */

let lockDepth_ = 0;

/** 所有写入都包在这里：同一时间只有一个人在写。可以重复进入（里面再调用也不会卡住）。 */
function withLock_(fn) {
  if (lockDepth_ > 0) return fn();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw userError_('系统正忙（很多人同时提交），请等几秒再试一次。');
  lockDepth_++;
  try {
    const result = fn();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lockDepth_--;
    lock.releaseLock();
  }
}

/* ---------- 时间 ---------- */

function tz_() {
  return Session.getScriptTimeZone() || 'Asia/Kuala_Lumpur';
}

function toMs_(v) {
  if (v instanceof Date) return v.getTime();
  if (!v) return 0;
  const d = new Date(v);
  return isNaN(d.getTime()) ? 0 : d.getTime();
}

/** 给人看的时间：14.12.2026 08:30（统一写法，维护者定 2026-12-30）。存的还是 Sheet 的日期 */
function fmtTime_(v) {
  const ms = toMs_(v);
  return ms ? Utilities.formatDate(new Date(ms), tz_(), 'dd.MM.yyyy HH:mm') : '';
}

/** 给程序比较的日期：2026-12-14（照字排得对）。给人看的用 fmtDay_ */
function fmtDate_(v) {
  const ms = toMs_(v);
  return ms ? Utilities.formatDate(new Date(ms), tz_(), 'yyyy-MM-dd') : '';
}

/** 给人看的日期：14.12.2026 */
function fmtDay_(v) {
  const ms = toMs_(v);
  return ms ? Utilities.formatDate(new Date(ms), tz_(), 'dd.MM.yyyy') : '';
}

function yearOf_(date) {
  return parseInt(Utilities.formatDate(date, tz_(), 'yyyy'), 10);
}
