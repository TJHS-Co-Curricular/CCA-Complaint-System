/**
 * Config.gs — 版本号、程序名；系统设定（存在 Script Properties）。
 * 读取（缺的、写错的用默认值）、管理员在「系统设定」页修改（先验证再保存）、验证根文件夹和 Sheet。
 *
 * 版本号只有这一个来源（全局规范 30-version-changelog.md）：网页页脚、日志都读这里，不准别处写死。
 * 不要手改版本号：用 node push.js 发布，它会改 APP_VERSION / APP_DATE、CHANGELOG、README。
 */

var APP_VERSION = '1.12.0';
var APP_DATE = '2027-01-01';
/** 中文程序名：网页标题、页脚用 */
var APP_TITLE = '循人中学联课活动处 · 班级/学会投诉记录系统';
var APP_SHORT = '投诉记录系统';
/** 页脚用的程序名：© 年份 循人中学 · 程序名 · v版本号 */
var APP_NAME = '班级/学会投诉记录系统';

let settingsMemo_ = null;

/** 目前的设置（每次执行只读一次）。 */
function getSettings_() {
  if (settingsMemo_) return settingsMemo_;
  const raw = PropertiesService.getScriptProperties().getProperties();
  const n = normalizeSettings_(raw);
  if (n.warnings.length) console.warn('[注意] 设置有问题：' + n.warnings.join('；'));
  settingsMemo_ = n.values;
  settingsMemo_._warnings = n.warnings;
  return settingsMemo_;
}

function defaultBlockedRegex_() {
  return SETTINGS_DEF.filter(function (d) { return d.key === 'BLOCKED_EMAIL_REGEX'; })[0].def;
}

/**
 * 检查根文件夹：存在、没被删除、是文件夹、部署者可以在里面新增文件。
 * 回传 { ok, name, url, reason, warning }。warning = 文件夹被设成公开或网域共享。
 */
function inspectRootFolder_(id) {
  let f;
  try {
    f = Drive.Files.get(id, {
      fields: 'id,name,mimeType,trashed,capabilities(canAddChildren,canEdit)',
      supportsAllDrives: true
    });
  } catch (e) {
    return { ok: false, reason: '找不到这个文件夹，或部署者没有权限打开它（' + e.message + '）' };
  }
  if (f.mimeType !== 'application/vnd.google-apps.folder') return { ok: false, reason: '这个 ID 不是文件夹' };
  if (f.trashed) return { ok: false, reason: '这个文件夹在回收站里' };
  if (!f.capabilities || !f.capabilities.canAddChildren) return { ok: false, reason: '部署者对这个文件夹没有编辑权限' };
  const info = { ok: true, id: f.id, name: f.name, url: 'https://drive.google.com/drive/folders/' + f.id, warning: '' };
  try {
    const perms = listPermissions_(f.id);
    const open = perms.filter(function (p) { return p.type === 'anyone' || p.type === 'domain'; });
    if (open.length) info.warning = '这个文件夹被设成「公开」或「网域共享」，照片里可能有学生，请到 Drive 把共享改成「受限」。';
  } catch (e) {
    info.warning = '无法检查共享设置（' + e.message + '）';
  }
  return info;
}

/** 检查数据库 Sheet：打得开，而且已经有全部工作表。 */
function inspectSpreadsheet_(id) {
  let s;
  try {
    s = SpreadsheetApp.openById(id);
  } catch (e) {
    return { ok: false, reason: '打不开这个 Sheet（' + e.message + '）' };
  }
  const missing = Object.keys(SHEETS).map(function (k) { return SHEETS[k].name; })
    .filter(function (n) { return !s.getSheetByName(n); });
  if (missing.length) return { ok: false, reason: '这个 Sheet 缺少工作表：' + missing.join('、') + '。请先在编辑器把 SPREADSHEET_ID 改成它，再执行 setup()' };
  return { ok: true, name: s.getName(), url: s.getUrl() };
}

/* ======================= 给网页调用（管理员） ======================= */

/** 系统设定页：目前的设置、根文件夹名称和链接、暂存照片数量。 */
function adminGetSettings() {
  const c = adminCtx_();
  const s = c.settings;
  const out = { values: {}, defs: SETTINGS_DEF, warnings: s._warnings || [], isSystem: c.email === systemEmail_() };
  SETTINGS_DEF.forEach(function (d) {
    const v = s[d.key];
    out.values[d.key] = settingText_(d, v);
  });
  out.photoDirect = photoDirect_(c);   // 接上统一权限后，只有系统账号打得开照片文件夹
  out.root = s.ROOT_FOLDER_ID ? inspectRootFolder_(s.ROOT_FOLDER_ID) : { ok: false, reason: '还没设置' };
  out.sheet = s.SPREADSHEET_ID ? { ok: true, url: ss_().getUrl(), name: ss_().getName() } : { ok: false };
  try { out.temp = tempStatus_(); } catch (e) { out.temp = { error: e.message }; }
  return out;
}

/** 一项设置在网页上的写法（adminGetSettings 送出去、保存时比对都用它） */
function settingText_(d, v) {
  return d.type === 'bool' ? (v ? 'yes' : 'no') : String(v);
}

/** 保存设置：先全部验证，有一项不合格就整份不保存。old = 网页打开时的值：要改的那一项别人刚改过就挡下 */
function adminSaveSettings(input, old0) {
  const c = adminCtx_();
  if (old0) {
    const clash = SETTINGS_DEF.filter(function (d) {
      return input && input[d.key] !== old0[d.key] && settingText_(d, c.settings[d.key]) !== String(old0[d.key]);
    }).map(function (d) { return d.label; });
    if (clash.length) throw userError_('没有保存。别人刚改过：' + clash.join('、') + '。请按「重新载入」再改。');
    // 我没动的那几项用现在的值，不要拿打开网页时的旧值盖掉别人的修改
    input = Object.assign({}, input);
    SETTINGS_DEF.forEach(function (d) { if (input[d.key] === old0[d.key]) input[d.key] = settingText_(d, c.settings[d.key]); });
  }
  const v = validateSettingsInput_(input || {});
  if (v.errors.length) throw userError_('没有保存。请修正：\n· ' + v.errors.join('\n· '));
  const props = PropertiesService.getScriptProperties();
  const old = props.getProperties();
  const changed = SETTINGS_DEF.filter(function (d) { return String(old[d.key] == null ? '' : old[d.key]) !== v.values[d.key]; });
  if (!changed.length) return { changed: [], warnings: [] };
  const no = changed.filter(function (d) { return d.ownerOnly; }).map(function (d) { return d.label; });
  if (no.length && c.email !== systemEmail_()) throw userError_('没有保存。只有系统账号可以改：' + no.join('、') + '。');

  const warnings = [];
  let rootInfo = null;
  if (v.values.ROOT_FOLDER_ID !== old.ROOT_FOLDER_ID) {
    rootInfo = inspectRootFolder_(v.values.ROOT_FOLDER_ID);
    if (!rootInfo.ok) throw userError_('没有保存。照片根文件夹验证不通过：' + rootInfo.reason + '。');
    if (rootInfo.warning) warnings.push(rootInfo.warning);
  }
  if (v.values.SPREADSHEET_ID !== old.SPREADSHEET_ID) {
    const si = inspectSpreadsheet_(v.values.SPREADSHEET_ID);
    if (!si.ok) throw userError_('没有保存。数据库 Sheet 验证不通过：' + si.reason + '。');
    warnings.push('已换数据库：之后的记录、名单和管理员都以新的 Sheet 为准。');
  }
  if (isBlockedEmail_(c.email, v.values.BLOCKED_EMAIL_REGEX)) {
    throw userError_('没有保存。新的 BLOCKED_EMAIL_REGEX 会挡住你自己（' + c.email + '），请改写。');
  }

  return withLock_(function () {
    const toSave = {};
    changed.forEach(function (d) { toSave[d.key] = v.values[d.key]; });
    props.setProperties(toSave, false);
    settingsMemo_ = null;
    const detail = changed.map(function (d) {
      return d.key + '：' + (old[d.key] == null ? '（空）' : old[d.key]) + ' → ' + v.values[d.key];
    }).join('；');
    // 换了数据库：日志写进新的 Sheet
    ssMemo_ = null;
    Object.keys(sheetMemo_).forEach(function (k) { delete sheetMemo_[k]; });
    log_(c.email, '改设置', '', detail);
    if (rootInfo) {
      // 换了根文件夹：没接上统一权限才把所有管理员加成新文件夹的查看者（接上后照片只经过网页看）
      if (!centralUrl_()) {
        const r = syncAllAdminsViewer_(v.values.ROOT_FOLDER_ID, c.email);
        if (r.failed.length) warnings.push('以下管理员没能加进新根文件夹的查看者：' + r.failed.join('、'));
      }
      warnings.push('旧根文件夹的共享不会自动移除，需要时请到 Drive 手动处理。');
    }
    return { changed: changed.map(function (d) { return d.key; }), warnings: warnings };
  });
}
