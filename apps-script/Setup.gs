/**
 * Setup.gs — 试算表选单、第一次安装。和联课处应用中心一样：试算表上面的选单（项目名称）有
 * 「初始化 / 修复分页」和「检查 / 更新授权」（维护者定 2026-12-30）。程序要绑在数据库试算表里才有选单；
 * 还是独立脚本时，照旧在编辑器执行 setup()、appMenuAuth()。setup() 做的事：
 *  1. 在 SPREADSHEET_ID 指定的 Sheet 建立所有工作表和标题行（已有的不动，只补缺的标题）。
 *  2. 写入默认设置（只补缺的，不改已经写的值）。
 *  3. 没接上统一权限、而且 BOOTSTRAP_ADMIN 有设定时，加进「管理员」表，并加成照片根文件夹的查看者。
 *  4. 安装每天凌晨 3 点清理暂存照片的触发器。
 *  5. 锁住全部工作表：只有部署者（联课处公用账号）能直接改；老师和管理员一律经过网页。
 * 可以重复执行，不会弄坏已有的资料。
 *
 * 检查 / 更新授权：程序加了新权限后按，不用到 Google 账号解除授权再重来。
 */

/** 打开试算表时加选单（简单触发器，不碰任何资料） */
function onOpen() {
  SpreadsheetApp.getUi().createMenu(APP_SHORT)
    .addItem('初始化 / 修复分页', 'appMenuInit')
    .addItem('检查 / 更新授权', 'appMenuAuth')
    .addToUi();
}

function appMenuInit() {
  adminCtx_();
  tell_('完成。\n· ' + setup().join('\n· ') + '\n\n请用网页修改资料，不要直接改分页。');   // setup() 第一行检查是不是系统账号
}

/** 结果弹出来给人看；没有试算表画面（独立脚本、在编辑器执行）时看执行日志 */
function tell_(text) {
  console.log(text);
  if (!boundSs_()) return;
  try { SpreadsheetApp.getUi().alert(text); } catch (e) { /* 没有画面：上面已经写进执行日志 */ }
}

function setup() {
  if (!isDeployer_()) throw userError_('只有部署者（系统账号，也是试算表的拥有者）可以初始化。');
  const props = PropertiesService.getScriptProperties();
  const report = [];

  // 0. 绑在试算表里：那一份就是数据库，不用手填 ID；已经填了别的就停下来，不要两份混着用
  const bound = boundSs_(), hasId = props.getProperty('SPREADSHEET_ID');
  if (bound && !hasId) {
    props.setProperty('SPREADSHEET_ID', bound.getId());
    report.push('数据库 = 这一份试算表');
  } else if (bound && hasId !== bound.getId()) {
    throw userError_('没有初始化。脚本属性 SPREADSHEET_ID 填的不是这一份试算表。请：改成这一份的 ID，或删掉那一项再按一次。');
  }

  // 1. 默认设置：只补不改
  const existing = props.getProperties();
  const add = {};
  SETTINGS_DEF.forEach(function (d) {
    if (existing[d.key] == null && d.def !== '') add[d.key] = d.def;
  });
  if (Object.keys(add).length) {
    props.setProperties(add, false);
    report.push('补上默认设置：' + Object.keys(add).join('、'));
  }
  if (!existing.SPREADSHEET_ID) throw new Error('请先在「项目设置 → 脚本属性」填 SPREADSHEET_ID（数据库 Sheet 的 ID），再执行 setup()。');

  // 2. 工作表和标题行
  const ss = SpreadsheetApp.openById(existing.SPREADSHEET_ID);
  ss.setSpreadsheetTimeZone(Session.getScriptTimeZone());
  Object.keys(SHEETS).forEach(function (k) {
    const def = SHEETS[k];
    let sh = ss.getSheetByName(def.name);
    if (!sh) {
      sh = ss.insertSheet(def.name);
      sh.getRange(1, 1, 1, def.headers.length).setValues([def.headers]).setFontWeight('bold');
      sh.setFrozenRows(1);
      report.push('建立工作表「' + def.name + '」');
      return;
    }
    const width = Math.max(sh.getLastColumn(), 1);
    const header = sh.getRange(1, 1, 1, width).getValues()[0].map(function (h) { return String(h).trim(); });
    const missing = def.headers.filter(function (h) { return header.indexOf(h) < 0; });
    if (missing.length) {
      const start = header.every(function (h) { return !h; }) ? 1 : sh.getLastColumn() + 1;
      sh.getRange(1, start, 1, missing.length).setValues([missing]).setFontWeight('bold');
      sh.setFrozenRows(1);
      report.push('「' + def.name + '」补上标题：' + missing.join('、'));
    }
  });
  // 3. 第一位管理员
  settingsMemo_ = null;
  const boot = normEmail_(props.getProperty('BOOTSTRAP_ADMIN'));
  if (centralUrl_()) {
    report.push('已接上统一权限：管理员看「联课处应用中心」，不处理 BOOTSTRAP_ADMIN，也不加照片文件夹的查看者');
  } else if (boot) {
    const t = readTable_(SHEETS.ADMINS);
    if (!t.rows.some(function (r) { return normEmail_(r['邮箱']) === boot; })) {
      withLock_(function () { appendRows_(t, [{ '邮箱': boot, '姓名': '（第一位管理员）', '加入时间': new Date() }]); });
      log_(currentEmail_(), '名单·管理员', '', 'setup() 加入 BOOTSTRAP_ADMIN ' + boot);
      report.push('加入第一位管理员：' + boot);
    }
    const root = props.getProperty('ROOT_FOLDER_ID');
    if (root) {
      const g = grantViewer_(root, boot);
      log_(currentEmail_(), 'Drive权限', '', boot + '：' + g.note);
      report.push('Drive 权限（' + boot + '）：' + g.note);
    }
  } else {
    report.push('[注意] 没有设 BOOTSTRAP_ADMIN，目前只有系统账号（部署者）能打开管理页面。');
  }

  // 4. 根文件夹检查
  const rootId = props.getProperty('ROOT_FOLDER_ID');
  if (rootId) {
    const info = inspectRootFolder_(rootId);
    report.push(info.ok ? '照片根文件夹：' + info.name + (info.warning ? '  [注意] ' + info.warning : '') : '[注意] 照片根文件夹有问题：' + info.reason);
  } else {
    report.push('[注意] 还没设 ROOT_FOLDER_ID，老师暂时不能上传照片。');
  }

  // 5. 每天清理暂存的触发器（不重复安装）
  const has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'cleanupTempUploads'; });
  if (!has) {
    ScriptApp.newTrigger('cleanupTempUploads').timeBased().everyDays(1).atHour(3).create();
    report.push('安装每天凌晨 3 点清理暂存照片的触发器');
  }

  // 6. 锁住全部工作表（Sheet 是数据库，避免有人直接改坏）
  const locked = protectAllSheets_(ss);
  report.push('锁住工作表：' + locked.join('、') + '（只有部署者能直接改）');

  log_(currentEmail_(), '改设置', '', 'setup()：' + report.join('；'));
  console.log('setup() 完成（' + APP_TITLE + ' v' + APP_VERSION + '）：\n- ' + report.join('\n- '));
  return report;
}

const PROTECT_NOTE_ = '投诉记录系统：请用网页修改';

/**
 * 锁住 Sheet 里的全部工作表：只有部署者（执行 setup() 的公用账号）能编辑，其他编辑者和「网域可编辑」都拿掉。
 * 网页的写入以部署者身份执行，不受影响。重复执行不会叠加保护（本系统加的保护先拿掉再加）；
 * 别人手动加的其它保护不动。回传锁住的工作表名称。
 */
function protectAllSheets_(ss) {
  const me = normEmail_(Session.getEffectiveUser().getEmail());
  return ss.getSheets().map(function (sh) {
    sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach(function (p) {
      if (p.getDescription && p.getDescription() === PROTECT_NOTE_) p.remove();
    });
    const p = sh.protect().setDescription(PROTECT_NOTE_);
    try {
      p.removeEditors(p.getEditors().filter(function (u) { return normEmail_(u.getEmail()) !== me; }));
      if (p.canDomainEdit()) p.setDomainEdit(false);
    } catch (e) {
      // Sheet 的拥有者不能被移出编辑者；其它人照样已经拿掉
      console.warn('锁「' + sh.getName() + '」时有编辑者没能移除：' + e.message);
    }
    return sh.getName();
  });
}

/* ======================= 检查 / 更新授权（维护者定 2026-12-30） =======================
 * 试算表选单「检查 / 更新授权」，结果弹出来；独立脚本没有选单，在编辑器选 appMenuAuth 按「执行」，看「执行日志」。
 * 还没授权时 Google 会先自己跳出「需要授权」（所有权限一次问完），允许之后程序把每样服务实际用一次。
 */

function appMenuAuth() {
  adminCtx_();
  if (!isDeployer_()) throw userError_('只有系统账号（部署者）可以检查授权。');
  const text = authReport_();
  tell_(text);
  return text;
}

/** 每样用一次，回一段说明。✔ 能用、✘ 要处理、・ 提醒。都直接读，不看缓存；不改任何资料 */
function authReport_() {
  const lines = [], props = PropertiesService.getScriptProperties();
  let need = false, bad = false;
  const why = function (e) { return String(e && e.message || e).slice(0, 200); };
  const yes = function (s) { lines.push('✔ ' + s); }, no = function (s) { bad = true; lines.push('✘ ' + s); }, note = function (s) { lines.push('・ ' + s); };
  try {
    const info = ScriptApp.getAuthorizationInfo(ScriptApp.AuthMode.FULL);
    if (info.getAuthorizationStatus() === ScriptApp.AuthorizationStatus.REQUIRED) { need = true; lines.push('✘ 还要授权：请打开这个网址按「允许」：' + info.getAuthorizationUrl()); }
  } catch (e) { no('查不到授权状态：' + why(e)); }

  const db = inspectSpreadsheet_(props.getProperty('SPREADSHEET_ID'));
  if (db.ok) yes('数据库 Sheet：读得到，工作表齐全'); else no('数据库 Sheet：' + db.reason);

  const bound = boundSs_();
  if (bound && bound.getId() !== props.getProperty('SPREADSHEET_ID')) no('脚本属性 SPREADSHEET_ID 不是这一份试算表：网页的资料存在别的试算表');

  const url = centralUrl_();
  if (!url) note('联课处应用中心：还没接上（名单管理 › 管理员 最下面的网址没填）');
  else {
    try { centralFetch_(url); yes('联课处应用中心：权限读得到，有本系统那一栏，共用格式版本认得'); } catch (e) { no('联课处应用中心的权限：' + why(e)); }
    try { const lk = yearLockFetch_(url); yes('年份锁：读得到（' + (lk.length ? '锁住：' + lk.join('、') : '没有锁住的年份') + '）'); } catch (e) { no('联课处应用中心的年份锁：' + why(e)); }
    try { yes('学会名单：读得到（' + clubsFetch_().length + ' 个学会）'); } catch (e) { no('联课处应用中心的学会名单：' + why(e)); }
    try { const k = classesFetch_(null); yes('班级：读得到（' + k.year + ' 年，' + k.list.length + ' 班）'); }
    catch (e) { const s = '联课处应用中心的班级：' + why(e); if (classesCopy_()) no(s); else note(s); }   // 还没改用 = 只提醒
  }

  const rootId = props.getProperty('ROOT_FOLDER_ID');
  if (!rootId) no('照片根文件夹：还没设 ROOT_FOLDER_ID');
  else {
    try {
      const info = inspectRootFolder_(rootId);
      if (!info.ok) throw new Error(info.reason);
      DriveApp.getFolderById(rootId).getName();   // 照片的读写用 DriveApp，和上面的进阶服务分开试
      yes('照片根文件夹（云端硬盘）：打得开，可以新增文件');
      if (info.warning) note('照片根文件夹：' + info.warning);
    } catch (e) { no('照片根文件夹（云端硬盘）：' + why(e)); }
  }

  try {
    const on = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'cleanupTempUploads'; });
    if (on) yes('每天清理暂存照片的触发器：装好了'); else no('每天清理暂存照片的触发器：还没装，请执行一次 setup()');
  } catch (e) { no('触发器：' + why(e)); }

  const me = systemEmail_();
  try {
    const nm = directoryNameFrom_(People.People.searchDirectoryPeople({
      query: me, readMask: 'names,emailAddresses', sources: ['DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE'], pageSize: 5
    }), me);
    if (nm) yes('学校通讯录：查得到（' + me + ' = ' + nm + '）'); else note('学校通讯录：可以查，但里面没有 ' + me + ' 的姓名');
  } catch (e) { note('学校通讯录：查不到（' + why(e) + '）。学校没开「通讯录共享」也会这样，姓名改用名单里的，不影响其它功能'); }

  return (need ? '授权还没完成。' : bad ? '授权好了，但有 ✘ 的要处理。' : '授权都好了。') + '（' + APP_SHORT + ' v' + APP_VERSION + '）\n\n' + lines.join('\n') +
    '\n\n网页要用新的程序，还要到 部署 › 管理部署 › 编辑 › 新版本。';
}
