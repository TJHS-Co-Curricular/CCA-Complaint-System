/**
 * Stats.gs — 统计（按对象数投诉次数，只算「有效」）和导出 CSV（管理员）。
 * 导出按网页上目前筛选出来的编号清单导出，所以和总览看到的一定一样。
 */

/**
 * 统计。f = { from:'01.01.2026', to:'30.06.2026'（也认得 2026-01-01；回传的是 2026-01-01）, type:'' | '班级' | '学会', includeZero:bool }
 * 日期按提交日期（学校时区）比较，含头含尾。
 */
function adminStats(f) {
  const c = adminCtx_();
  f = f || {};
  const from = dateIn_(f.from), to = dateIn_(f.to);
  if (from === null || to === null) throw userError_('日期写法不对，请写成 日.月.年，例：05.01.2027。');
  const type = TARGET_TYPES.indexOf(f.type) >= 0 ? f.type : '';
  const counts = {};
  readTable_(SHEETS.COMPLAINTS).rows.forEach(function (r) {
    if (String(r['状态']) !== STATUS.VALID) return;
    if (type && String(r['对象类型']) !== type) return;
    const d = fmtDate_(r['提交时间']);
    if ((from && d < from) || (to && d > to)) return;
    const k = String(r['对象类型']) + '|' + String(r['对象名称']);
    counts[k] = (counts[k] || 0) + 1;
  });
  const units = unitRows_();
  const enabled = {};
  units.forEach(function (u) { enabled[String(u['类型']) + '|' + String(u['名称'])] = parseBool_(u['启用']) !== false; });
  if (f.includeZero) {
    units.forEach(function (u) {
      const k = String(u['类型']) + '|' + String(u['名称']);
      if ((!type || String(u['类型']) === type) && parseBool_(u['启用']) !== false && counts[k] == null) counts[k] = 0;
    });
  }
  const rows = Object.keys(counts).map(function (k) {
    const p = k.split('|');
    return { type: p[0], name: p.slice(1).join('|'), count: counts[k], enabled: enabled[k] !== false };
  }).sort(function (a, b) { return b.count - a.count || a.type.localeCompare(b.type, 'zh') || a.name.localeCompare(b.name, 'zh'); });
  return { rows: rows, total: rows.reduce(function (s, r) { return s + r.count; }, 0), from: from, to: to, by: c.email };
}

/** 导出 CSV（UTF-8 BOM）。ids = 网页上目前筛选出来的编号。回传 { filename, csv }。 */
function adminExportCsv(ids) {
  const c = adminCtx_();
  const want = {};
  (ids || []).forEach(function (id) { want[String(id)] = true; });
  const photos = photosById_();
  const direct = photoDirect_(c), page = ScriptApp.getService().getUrl() + '?page=admin&id=';   // 接上统一权限后：链接改成本系统的网页
  const rows = readTable_(SHEETS.COMPLAINTS).rows
    .filter(function (r) { return want[String(r['编号'])]; })
    .sort(function (a, b) { return toMs_(b['提交时间']) - toMs_(a['提交时间']); });
  const out = [['编号', '提交时间', '投诉者邮箱', '投诉者姓名', '对象类型', '对象名称', '投诉事项', '照片数',
    '状态', '内部备注', '作废原因', '撤回时间', '证据文件夹', '照片链接']];
  rows.forEach(function (r) {
    const links = !direct ? page + encodeURIComponent(String(r['编号'])) : (photos[String(r['编号'])] || []).map(function (p) {
      return 'https://drive.google.com/file/d/' + p['Drive文件ID'] + '/view';
    }).join('\n');
    out.push([String(r['编号']), fmtTime_(r['提交时间']), String(r['投诉者邮箱']), String(r['投诉者姓名']),
      String(r['对象类型']), String(r['对象名称']), String(r['投诉事项']), Number(r['照片数']) || 0,
      String(r['状态']), String(r['内部备注'] || ''), String(r['作废原因'] || ''), fmtTime_(r['撤回时间']),
      direct ? String(r['证据文件夹URL'] || '') : '', links]);
  });
  const stamp = Utilities.formatDate(new Date(), tz_(), 'yyyyMMdd_HHmm');
  log_(c.email, '导出', '', '导出 CSV，' + rows.length + ' 条');
  return { filename: '投诉记录_' + stamp + '.csv', csv: toCsv_(out), count: rows.length };
}
