/**
 * Setup.gs — 第一次安装：在 Apps Script 编辑器里执行 setup()。
 *  1. 在 SPREADSHEET_ID 指定的 Sheet 建立所有工作表和标题行（已有的不动，只补缺的标题）。
 *  2. 写入默认设置（只补缺的，不改已经写的值）。
 *  3. 没接上统一权限、而且 BOOTSTRAP_ADMIN 有设定时，加进「管理员」表，并加成照片根文件夹的查看者。
 *  4. 安装每天凌晨 3 点清理暂存照片的触发器。
 *  5. 锁住全部工作表：只有部署者（联课处公用账号）能直接改；老师和管理员一律经过网页。
 * 可以重复执行，不会弄坏已有的资料。
 */

function setup() {
  if (!isDeployer_()) throw userError_('只有部署者可以在 Apps Script 编辑器里执行 setup()。');
  const props = PropertiesService.getScriptProperties();
  const report = [];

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
