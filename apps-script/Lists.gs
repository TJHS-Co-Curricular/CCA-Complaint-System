/**
 * Lists.gs — 名单管理（管理员）：班级学会、教师、管理员。
 *  - 班级学会：新增、改名、停用 / 启用、批量贴上（一行「名称,类型」）。停用的不出现在下拉选单，旧记录保留。
 *    学会、班级各自改用应用中心的名单后（Central.gs），那一种就不能在这里改。
 *  - 教师：新增 / 更新、批量贴上（一行「邮箱」或「邮箱,姓名」）。被 BLOCKED_EMAIL_REGEX 挡住的账号不能加。
 *  - 姓名一律按邮箱从学校通讯录取，查不到才用管理员手填的（lang-apps-script 第 8 节，维护者定 2026-12-18）。
 *  - 批量贴上：有一行不对就整批不写（全局规范「整批写或整批不写」，维护者定 2026-12-14），回传每行的原因。
 *  - 管理员：新增、停用 / 改回（不删除；不能停用自己、不能停用最后一位；别人刚改过就挡下）。
 *    同时同步照片根文件夹的 Drive 查看者权限（lang-apps-script 第 9 节，维护者定 2026-12-18）。
 *    接上统一权限（Central.gs）后这些都停用，管理员到「联课处应用中心」改。
 */

function listsView_(me) {
  const central = centralStatus_(me);
  return {
    central: central,
    clubs: clubsState_(),
    classes: classesState_(),
    units: unitRows_().map(function (u) {
      return { code: String(u['代码'] || ''), name: String(u['名称']), type: String(u['类型']), enabled: parseBool_(u['启用']) !== false };
    }).sort(function (a, b) {   // 学会有编号（应用中心的）就照编号排，没有的照名称
      return a.type !== b.type ? a.type.localeCompare(b.type, 'zh') : a.code !== b.code ? (a.code < b.code ? -1 : 1) : a.name.localeCompare(b.name, 'zh');
    }),
    teachers: readTable_(SHEETS.TEACHERS).rows.map(function (t) {
      return { email: String(t['邮箱']), name: String(t['姓名']), source: String(t['来源'] || ''), added: fmtDay_(t['加入时间']) };
    }).sort(function (a, b) { return a.email.localeCompare(b.email); }),
    admins: central.on ? [] : readTable_(SHEETS.ADMINS).rows.map(function (a) {
      return {
        email: String(a['邮箱']), name: String(a['姓名']), added: fmtDay_(a['加入时间']),
        status: adminStatus_(a), updated: fmtTime_(a['更新时间']), isMe: normEmail_(a['邮箱']) === me
      };
    }),
    bootstrap: central.on ? '' : normEmail_(PropertiesService.getScriptProperties().getProperty('BOOTSTRAP_ADMIN'))
  };
}

/** 管理员那一行的状态：'' = 管理员，「停用」= 不是管理员 */
function adminStatus_(row) {
  return String(row['状态'] || '').trim() === ADMIN_DISABLED ? ADMIN_DISABLED : '';
}

/** 姓名：通讯录查得到用通讯录的；查不到才用管理员手填的，没填就挡下。回传 { name, fromDirectory } */
function pickName_(email, typed) {
  const dir = directoryName_(email);
  if (dir) return { name: dir, fromDirectory: true };
  if (!String(typed || '').trim()) throw userError_('通讯录查不到 ' + email + ' 的姓名，请手填。');
  return { name: cleanText_(typed, LIMITS.NAME, '姓名', true), fromDirectory: false };
}

function findUnit_(t, type, name) {
  const k = unitKey_(type, name);
  return t.rows.filter(function (u) { return unitKey_(u['类型'], u['名称']) === k; })[0];
}

function checkUnitInput_(type, name) {
  if (TARGET_TYPES.indexOf(type) < 0) throw userError_('类型只能是「班级」或「学会」。');
  return cleanText_(name, LIMITS.UNIT, '名称', true);
}

/* ======================= 给网页调用（管理员） ======================= */

function adminGetLists() {
  const c = adminCtx_();
  return listsView_(c.email);
}

function adminAddUnit(type, name) {
  const c = adminCtx_();
  unitLocked_(type);
  const n = checkUnitInput_(type, name);
  return withLock_(function () {
    const t = readTable_(SHEETS.UNITS);
    if (findUnit_(t, type, n)) throw userError_(type + '「' + n + '」已经在名单里。');
    appendRows_(t, [{ '名称': n, '类型': type, '启用': 'yes' }]);
    log_(c.email, '名单·班级学会', '', '新增 ' + type + '「' + n + '」');
    return listsView_(c.email);
  });
}

/** 改名：只改名单。旧记录保留当时的名称（不会自动跟着改）。 */
function adminRenameUnit(type, oldName, newName) {
  const c = adminCtx_();
  unitLocked_(type);
  const n = checkUnitInput_(type, newName);
  return withLock_(function () {
    const t = readTable_(SHEETS.UNITS);
    const u = findUnit_(t, type, oldName);
    if (!u) throw userError_('找不到' + type + '「' + oldName + '」。');
    if (unitKey_(type, oldName) !== unitKey_(type, n) && findUnit_(t, type, n)) throw userError_(type + '「' + n + '」已经存在。');
    u['名称'] = n;
    updateRow_(t, u);
    log_(c.email, '名单·班级学会', '', '改名 ' + type + '「' + oldName + '」→「' + n + '」');
    return listsView_(c.email);
  });
}

function adminSetUnitEnabled(type, name, enabled) {
  const c = adminCtx_();
  unitLocked_(type);
  return withLock_(function () {
    const t = readTable_(SHEETS.UNITS);
    const u = findUnit_(t, type, name);
    if (!u) throw userError_('找不到' + type + '「' + name + '」。');
    u['启用'] = enabled ? 'yes' : 'no';
    updateRow_(t, u);
    log_(c.email, '名单·班级学会', '', (enabled ? '启用 ' : '停用 ') + type + '「' + u['名称'] + '」');
    return listsView_(c.email);
  });
}

/** 批量贴上班级学会：已经有的跳过（停用的会重新启用）。有一行不对就整批不写，回传 { ok:false, errors }。 */
function adminBatchUnits(text) {
  const c = adminCtx_();
  const p = parseUnitBatch_(text);
  p.items.forEach(function (it) { unitLocked_(it.type); });
  if (p.errors.length) return { ok: false, errors: p.errors, lists: listsView_(c.email) };
  return withLock_(function () {
    const t = readTable_(SHEETS.UNITS);
    const add = [], skipped = [], enabledAgain = [];
    p.items.forEach(function (it) {
      const u = findUnit_(t, it.type, it.name);
      if (!u) add.push({ '名称': it.name, '类型': it.type, '启用': 'yes' });
      else if (parseBool_(u['启用']) === false) { u['启用'] = 'yes'; updateRow_(t, u); enabledAgain.push(it.name); }
      else skipped.push(it.name);
    });
    appendRows_(t, add);
    log_(c.email, '名单·班级学会', '', '批量：新增 ' + add.length + '，重新启用 ' + enabledAgain.length + '，已有 ' + skipped.length);
    return { ok: true, lists: listsView_(c.email), added: add.length, enabledAgain: enabledAgain.length, skipped: skipped.length, errors: [] };
  });
}

/** 打完邮箱就查通讯录的姓名，给管理员核对（查不到回 ''，网页就让管理员手填）。 */
function adminLookupName(email) {
  adminCtx_();
  const e = normEmail_(email);
  if (!isValidEmail_(e)) throw userError_('邮箱格式不对。');
  return { email: e, name: directoryName_(e) };
}

/** 新增或更新一位教师：姓名从通讯录取，查不到才用 name。 */
function adminSaveTeacher(email, name) {
  const c = adminCtx_();
  const e = normEmail_(email);
  if (!isValidEmail_(e)) throw userError_('邮箱格式不对。');
  if (isBlockedEmail_(e, c.settings.BLOCKED_EMAIL_REGEX, defaultBlockedRegex_())) throw userError_('这个账号被 BLOCKED_EMAIL_REGEX 挡住，不能加进教师名单。');
  const pick = pickName_(e, name);
  const n = pick.name, src = pick.fromDirectory ? NAME_SOURCE.DIRECTORY : '管理员';
  return withLock_(function () {
    const t = readTable_(SHEETS.TEACHERS);
    const r = t.rows.filter(function (x) { return normEmail_(x['邮箱']) === e; })[0];
    if (r) {
      const old = String(r['姓名']);
      r['姓名'] = n;
      r['来源'] = src;
      updateRow_(t, r);
      log_(c.email, '名单·教师', '', '修改 ' + e + '：' + old + ' → ' + n);
    } else {
      appendRows_(t, [{ '邮箱': e, '姓名': n, '来源': src, '加入时间': new Date() }]);
      log_(c.email, '名单·教师', '', '新增 ' + e + '（' + n + '）');
    }
    return listsView_(c.email);
  });
}

/**
 * 批量贴上教师：姓名从通讯录取（人多时一次读整个通讯录），查不到用贴上的姓名；
 * 通讯录读不到、也没写姓名的：已经在名单的保留原来的姓名，新的人整批挡下。有一行不对就整批不写，回传 { ok:false, errors }。
 */
function adminBatchTeachers(text) {
  const c = adminCtx_();
  const p = parseTeacherBatch_(text, c.settings.BLOCKED_EMAIL_REGEX, defaultBlockedRegex_());
  if (p.errors.length) return { ok: false, errors: p.errors, lists: listsView_(c.email) };
  const dir = directoryNames_(p.items.map(function (it) { return it.email; }));
  return withLock_(function () {
    const t = readTable_(SHEETS.TEACHERS);
    const byEmail = {};
    t.rows.forEach(function (x) { byEmail[normEmail_(x['邮箱'])] = x; });
    const errors = [];
    p.items.forEach(function (it) {
      if (!dir[it.email] && !it.name && !byEmail[it.email]) errors.push({ line: it.line, text: it.text, reason: '通讯录查不到姓名，请写成「邮箱,姓名」' });
    });
    if (errors.length) return { ok: false, errors: errors, lists: listsView_(c.email) };
    const now = new Date();
    const add = [];
    let updated = 0, same = 0, fromDir = 0;
    p.items.forEach(function (it) {
      const r = byEmail[it.email];
      const n = dir[it.email] || it.name || String(r ? r['姓名'] : '');
      const src = dir[it.email] ? NAME_SOURCE.DIRECTORY : '批量';
      if (dir[it.email]) fromDir++;
      if (!r) add.push({ '邮箱': it.email, '姓名': n, '来源': src, '加入时间': now });
      else if (String(r['姓名']) !== n) { r['姓名'] = n; r['来源'] = src; updateRow_(t, r); updated++; }
      else same++;
    });
    appendRows_(t, add);
    log_(c.email, '名单·教师', '', '批量：新增 ' + add.length + '，改姓名 ' + updated + '，没变 ' + same + '（' + fromDir + ' 人从通讯录取姓名）');
    return { ok: true, lists: listsView_(c.email), added: add.length, updated: updated, same: same, fromDirectory: fromDir, errors: [] };
  });
}

/** 新增管理员（姓名从通讯录取，查不到才用 name），并把他加成照片根文件夹的查看者（不发通知信）。 */
function adminAddAdmin(email, name) {
  const c = adminCtx_();
  if (centralUrl_()) throw userError_(CENTRAL_LOCKED_MSG);
  const e = normEmail_(email);
  if (!isValidEmail_(e)) throw userError_('邮箱格式不对。');
  if (isBlockedEmail_(e, c.settings.BLOCKED_EMAIL_REGEX, defaultBlockedRegex_())) throw userError_('这个账号被 BLOCKED_EMAIL_REGEX 挡住，不能当管理员。');
  const n = pickName_(e, name).name;
  return withLock_(function () {
    const t = readTable_(SHEETS.ADMINS);
    const old = t.rows.filter(function (x) { return normEmail_(x['邮箱']) === e; })[0];
    if (old && adminStatus_(old) === ADMIN_DISABLED) throw userError_(e + ' 已经在名单里（停用中），请在上面按「改回」。');
    if (old) throw userError_(e + ' 已经是管理员。');
    const now = new Date();
    appendRows_(t, [{ '邮箱': e, '姓名': n, '加入时间': now, '状态': '', '更新时间': now }]);
    adminSetMemo_ = null;
    log_(c.email, '名单·管理员', '', '新增管理员 ' + e + '（' + n + '）');
    const g = grantViewer_(c.settings.ROOT_FOLDER_ID, e);
    log_(c.email, 'Drive权限', '', e + '：' + g.note);
    return { lists: listsView_(c.email), drive: g };
  });
}

/**
 * 停用 / 改回一位管理员（不删除那一行）。oldStatus = 网页打开时看到的状态（'' 或「停用」），和现在不同就挡下（别人刚改过）。
 * 不能停用自己、不能停用最后一位；停用时移除 Drive 查看者权限，改回时加回去。
 */
function adminSetAdminStatus(email, disable, oldStatus) {
  const c = adminCtx_();
  if (centralUrl_()) throw userError_(CENTRAL_LOCKED_MSG);
  const e = normEmail_(email);
  const want = disable ? ADMIN_DISABLED : '';
  if (disable && e === c.email) throw userError_('不能停用自己。');
  return withLock_(function () {
    const t = readTable_(SHEETS.ADMINS);
    const r = t.rows.filter(function (x) { return normEmail_(x['邮箱']) === e; })[0];
    if (!r) throw userError_('找不到这位管理员。');
    const now0 = adminStatus_(r);
    if (now0 !== String(oldStatus || '')) throw userError_(e + ' 刚被别人改过（现在是「' + (now0 || '管理员') + '」），请重新整理网页再试。');
    if (now0 === want) return { lists: listsView_(c.email), drive: { ok: true, note: '没有变' } };
    if (disable && t.rows.filter(function (x) { return adminStatus_(x) !== ADMIN_DISABLED; }).length <= 1) throw userError_('不能停用最后一位管理员。');
    r['状态'] = want;
    r['更新时间'] = new Date();
    updateRow_(t, r);
    adminSetMemo_ = null;
    log_(c.email, '名单·管理员', '', e + '：' + (now0 || '管理员') + ' → ' + (want || '管理员'));
    const boot = normEmail_(PropertiesService.getScriptProperties().getProperty('BOOTSTRAP_ADMIN'));
    let g;
    if (disable && boot === e) g = { ok: true, note: '他是 BOOTSTRAP_ADMIN，仍然算管理员，Drive 权限保留。要彻底停用，请在 Script Properties 删掉 BOOTSTRAP_ADMIN' };
    else g = disable ? revokeViewer_(c.settings.ROOT_FOLDER_ID, e) : grantViewer_(c.settings.ROOT_FOLDER_ID, e);
    log_(c.email, 'Drive权限', '', e + '：' + g.note);
    return { lists: listsView_(c.email), drive: g };
  });
}
