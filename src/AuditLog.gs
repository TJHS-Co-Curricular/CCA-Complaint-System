/**
 * AuditLog.gs — 操作日志：提交、撤回、作废、恢复、改备注、改设置、改名单、Drive 权限、清理暂存都记在「操作日志」表。
 */

function log_(email, action, id, detail) {
  withLock_(function () {
    const t = readTableTail_(SHEETS.LOGS);
    appendRows_(t, [{ '时间': new Date(), '操作者': email || '(系统)', '动作': action, '编号': id || '', '详情': String(detail || '').slice(0, 5000) }]);
  });
}

/** 日志表只需要标题行的位置，不必读整张表。 */
function readTableTail_(def) {
  const sh = sheet_(def);
  const width = sh.getLastColumn();
  const header = sh.getRange(1, 1, 1, width).getValues()[0].map(function (h) { return String(h).trim(); });
  const cols = {};
  header.forEach(function (h, i) { if (h && cols[h] == null) cols[h] = i; });
  return { sheet: sh, cols: cols, width: width, rows: [] };
}

/* ======================= 给网页调用（管理员） ======================= */

/** 最近的日志，新到旧，最多 3000 条（筛选在网页上做）。 */
function adminListLogs() {
  adminCtx_();
  const sh = sheet_(SHEETS.LOGS);
  const last = sh.getLastRow();
  if (last < 2) return [];
  const width = sh.getLastColumn();
  const header = sh.getRange(1, 1, 1, width).getValues()[0].map(function (h) { return String(h).trim(); });
  const idx = function (h) { return header.indexOf(h); };
  const n = Math.min(3000, last - 1);
  const values = sh.getRange(last - n + 1, 1, n, width).getValues();
  return values.reverse().map(function (r) {
    return {
      time: fmtTime_(r[idx('时间')]),
      who: String(r[idx('操作者')]),
      action: String(r[idx('动作')]),
      id: String(r[idx('编号')]),
      detail: String(r[idx('详情')])
    };
  });
}
