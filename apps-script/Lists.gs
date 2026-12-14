/**
 * Lists.gs — 名单管理（管理员）：班级学会、教师、管理员。
 *  - 班级学会：新增、改名、停用 / 启用、批量贴上（一行「名称,类型」）。停用的不出现在下拉选单，旧记录保留。
 *  - 教师：新增 / 修改、批量贴上（一行「邮箱,姓名」）。被 BLOCKED_EMAIL_REGEX 挡住的账号不能加。
 *  - 批量贴上：有一行不对就整批不写（全局规范「整批写或整批不写」，维护者定 2026-12-14），回传每行的原因。
 *  - 管理员：新增、移除（不能移除自己、不能移除最后一位）。同时同步照片根文件夹的 Drive 查看者权限。
 */

function listsView_(me) {
  return {
    units: readTable_(SHEETS.UNITS).rows.map(function (u) {
      return { name: String(u['名称']), type: String(u['类型']), enabled: parseBool_(u['启用']) !== false };
    }).sort(function (a, b) { return a.type === b.type ? a.name.localeCompare(b.name, 'zh') : a.type.localeCompare(b.type, 'zh'); }),
    teachers: readTable_(SHEETS.TEACHERS).rows.map(function (t) {
      return { email: String(t['邮箱']), name: String(t['姓名']), source: String(t['来源'] || ''), added: fmtDate_(t['加入时间']) };
    }).sort(function (a, b) { return a.email.localeCompare(b.email); }),
    admins: readTable_(SHEETS.ADMINS).rows.map(function (a) {
      return { email: String(a['邮箱']), name: String(a['姓名']), added: fmtDate_(a['加入时间']), isMe: normEmail_(a['邮箱']) === me };
    }),
    bootstrap: normEmail_(PropertiesService.getScriptProperties().getProperty('BOOTSTRAP_ADMIN'))
  };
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

/** 新增或修改一位教师。 */
function adminSaveTeacher(email, name) {
  const c = adminCtx_();
  const e = normEmail_(email);
  if (!isValidEmail_(e)) throw userError_('邮箱格式不对。');
  if (isBlockedEmail_(e, c.settings.BLOCKED_EMAIL_REGEX, defaultBlockedRegex_())) throw userError_('这个账号被 BLOCKED_EMAIL_REGEX 挡住，不能加进教师名单。');
  const n = cleanText_(name, LIMITS.NAME, '姓名', true);
  return withLock_(function () {
    const t = readTable_(SHEETS.TEACHERS);
    const r = t.rows.filter(function (x) { return normEmail_(x['邮箱']) === e; })[0];
    if (r) {
      const old = String(r['姓名']);
      r['姓名'] = n;
      r['来源'] = '管理员';
      updateRow_(t, r);
      log_(c.email, '名单·教师', '', '修改 ' + e + '：' + old + ' → ' + n);
    } else {
      appendRows_(t, [{ '邮箱': e, '姓名': n, '来源': '管理员', '加入时间': new Date() }]);
      log_(c.email, '名单·教师', '', '新增 ' + e + '（' + n + '）');
    }
    return listsView_(c.email);
  });
}

/** 批量贴上教师：已有的更新姓名。有一行不对就整批不写，回传 { ok:false, errors }。 */
function adminBatchTeachers(text) {
  const c = adminCtx_();
  const p = parseTeacherBatch_(text, c.settings.BLOCKED_EMAIL_REGEX, defaultBlockedRegex_());
  if (p.errors.length) return { ok: false, errors: p.errors, lists: listsView_(c.email) };
  return withLock_(function () {
    const t = readTable_(SHEETS.TEACHERS);
    const now = new Date();
    const add = [];
    let updated = 0, same = 0;
    p.items.forEach(function (it) {
      const r = t.rows.filter(function (x) { return normEmail_(x['邮箱']) === it.email; })[0];
      if (!r) add.push({ '邮箱': it.email, '姓名': it.name, '来源': '批量', '加入时间': now });
      else if (String(r['姓名']) !== it.name) { r['姓名'] = it.name; r['来源'] = '批量'; updateRow_(t, r); updated++; }
      else same++;
    });
    appendRows_(t, add);
    log_(c.email, '名单·教师', '', '批量：新增 ' + add.length + '，改姓名 ' + updated + '，没变 ' + same);
    return { ok: true, lists: listsView_(c.email), added: add.length, updated: updated, same: same, errors: [] };
  });
}

/** 新增管理员，并把他加成照片根文件夹的查看者（不发通知信）。 */
function adminAddAdmin(email, name) {
  const c = adminCtx_();
  const e = normEmail_(email);
  if (!isValidEmail_(e)) throw userError_('邮箱格式不对。');
  if (isBlockedEmail_(e, c.settings.BLOCKED_EMAIL_REGEX, defaultBlockedRegex_())) throw userError_('这个账号被 BLOCKED_EMAIL_REGEX 挡住，不能当管理员。');
  const n = cleanText_(name, LIMITS.NAME, '姓名', true);
  return withLock_(function () {
    const t = readTable_(SHEETS.ADMINS);
    if (t.rows.some(function (x) { return normEmail_(x['邮箱']) === e; })) throw userError_(e + ' 已经是管理员。');
    appendRows_(t, [{ '邮箱': e, '姓名': n, '加入时间': new Date() }]);
    adminSetMemo_ = null;
    log_(c.email, '名单·管理员', '', '新增 ' + e + '（' + n + '）');
    const g = grantViewer_(c.settings.ROOT_FOLDER_ID, e);
    log_(c.email, 'Drive权限', '', e + '：' + g.note);
    return { lists: listsView_(c.email), drive: g };
  });
}

/** 移除管理员（不能移除自己、不能移除最后一位），同时移除他的 Drive 查看者权限。 */
function adminRemoveAdmin(email) {
  const c = adminCtx_();
  const e = normEmail_(email);
  if (e === c.email) throw userError_('不能移除自己。');
  return withLock_(function () {
    const t = readTable_(SHEETS.ADMINS);
    const r = t.rows.filter(function (x) { return normEmail_(x['邮箱']) === e; })[0];
    if (!r) throw userError_('找不到这位管理员。');
    if (t.rows.length <= 1) throw userError_('不能移除最后一位管理员。');
    t.sheet.deleteRow(r._row);   // 管理员名单不是投诉记录，可以真正删除这一行
    adminSetMemo_ = null;
    log_(c.email, '名单·管理员', '', '移除 ' + e);
    const boot = normEmail_(PropertiesService.getScriptProperties().getProperty('BOOTSTRAP_ADMIN'));
    let g;
    if (boot === e) g = { ok: true, note: '他是 BOOTSTRAP_ADMIN，仍然算管理员，Drive 权限保留。要彻底移除，请在 Script Properties 删掉 BOOTSTRAP_ADMIN' };
    else g = revokeViewer_(c.settings.ROOT_FOLDER_ID, e);
    log_(c.email, 'Drive权限', '', e + '：' + g.note);
    return { lists: listsView_(c.email), drive: g };
  });
}
