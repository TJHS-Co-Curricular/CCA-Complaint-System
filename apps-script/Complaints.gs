/**
 * Complaints.gs — 投诉记录：定稿提交、我的投诉、撤回（老师）；总览、改备注、作废、恢复（管理员）。
 * 撤回、作废只改状态，照片保留。只有管理员的「永久删除」（adminDeleteComplaint）会真正删掉记录。
 */

const FINAL_CACHE_SEC = 6 * 60 * 60;

/** 记录 → 给网页的对象。forAdmin = false 时不含内部备注、作废原因。direct = 能不能拿 Drive 文件夹链接（photoDirect_）。 */
function complaintView_(r, settings, forAdmin, now, direct) {
  const ms = toMs_(r['提交时间']);
  const v = {
    id: String(r['编号']),
    time: fmtTime_(r['提交时间']),
    date: fmtDate_(r['提交时间']),   // 2026-12-14，网页筛选比较用，不显示
    year: complaintYear_(r),
    timeMs: ms,
    email: String(r['投诉者邮箱']),
    name: String(r['投诉者姓名']),
    type: String(r['对象类型']),
    target: String(r['对象名称']),
    content: String(r['投诉事项']),
    photoCount: Number(r['照片数']) || 0,
    status: String(r['状态'])
  };
  if (forAdmin) {
    v.note = String(r['内部备注'] || '');
    v.voidReason = String(r['作废原因'] || '');
    v.folderUrl = direct ? String(r['证据文件夹URL'] || '') : '';
    v.withdrawnAt = fmtTime_(r['撤回时间']);
    v.modifiedBy = String(r['最后修改人'] || '');
    v.modifiedAt = fmtTime_(r['最后修改时间']);
  } else {
    v.canWithdraw = canWithdraw_(ms, now, settings.WITHDRAW_DAYS, v.status);
    const dl = withdrawDeadline_(ms, settings.WITHDRAW_DAYS);
    v.withdrawDeadline = dl ? fmtTime_(new Date(dl)) : '';
  }
  return v;
}

function teacherName_(email) {
  const r = readTable_(SHEETS.TEACHERS).rows.filter(function (t) { return normEmail_(t['邮箱']) === email; })[0];
  return r ? String(r['姓名'] || '') : '';
}

function activeUnits_() {
  return unitRows_()
    .filter(function (u) { return parseBool_(u['启用']) !== false; })
    .map(function (u) { return { name: String(u['名称']), type: String(u['类型']) }; })
    .sort(function (a, b) { return a.name.localeCompare(b.name, 'zh'); });
}

/* ======================= 给网页调用（老师） ======================= */

/** 老师页面一打开就调用：账号、姓名、设置、可选的班级学会。 */
function getTeacherBootstrap() {
  const c = ctx_();
  const s = c.settings;
  // 姓名一律从学校通讯录取，查得到就固定；查不到用教师名单；都没有才让老师手填（lang-apps-script 第 8 节，维护者定 2026-12-18）
  const dirName = directoryName_(c.email);
  const name = dirName || teacherName_(c.email);
  return {
    email: c.email,
    name: name,
    nameKnown: !!name,
    nameFromDirectory: !!dirName,
    isAdmin: c.isAdmin,
    open: s.SUBMISSION_OPEN,
    locked: yearLockText_(yearOf_(new Date()), yearLocks_()),   // 有字 = 今年锁住（或读不到），先不能提交
    minPhotos: s.MIN_PHOTOS,
    maxPhotos: s.MAX_PHOTOS,
    withdrawDays: s.WITHDRAW_DAYS,
    units: activeUnits_(),
    limits: { content: LIMITS.CONTENT, name: LIMITS.NAME },
    version: APP_VERSION
  };
}

/**
 * 定稿：核对暂存照片 → 发编号 → 移到正式文件夹并改名 → 写记录。
 * req = { token, targetType, targetName, content, name, photos:[{photoId, thumbId}] }（photos 的顺序 = 序号）
 * 同一个 token 再送一次（网络重试），直接回传第一次的编号，不会重复建记录。
 */
function submitComplaint(req) {
  const c = ctx_();
  const s = c.settings;
  if (!s.SUBMISSION_OPEN) throw userError_('目前暂停提交投诉。');
  req = req || {};
  const token = String(req.token || '');
  if (!TOKEN_RE.test(token)) throw userError_('上传批次编号不对，请重新整理网页再试。');

  const cache = CacheService.getScriptCache();
  const finKey = 'fin_' + token;
  const done = cache.get(finKey);
  if (done) {
    const d = JSON.parse(done);
    if (d.email === c.email) return { id: d.id, repeated: true };
    throw userError_('上传批次编号不对，请重新整理网页再试。');
  }

  const type = String(req.targetType || '');
  if (TARGET_TYPES.indexOf(type) < 0) throw userError_('请选择对象类型（班级或学会）。');
  const targetIn = cleanText_(req.targetName, LIMITS.UNIT, '对象名称', true);
  const unit = activeUnits_().filter(function (u) { return u.type === type && normKey_(u.name) === normKey_(targetIn); })[0];
  if (!unit) throw userError_('「' + targetIn + '」不在启用中的' + type + '名单里，请重新选择。');
  const content = cleanText_(req.content, LIMITS.CONTENT, '投诉事项', true);

  const photos = Array.isArray(req.photos) ? req.photos : [];
  if (photos.length < s.MIN_PHOTOS) throw userError_('至少要上传 ' + s.MIN_PHOTOS + ' 张照片。');
  if (photos.length > s.MAX_PHOTOS) throw userError_('最多只能上传 ' + s.MAX_PHOTOS + ' 张照片。');
  const ids = {};
  photos.forEach(function (p) {
    [p && p.photoId, p && p.thumbId].forEach(function (x) {
      if (!x || ids[x]) throw userError_('照片数据重复或缺少，请重新上传。');
      ids[x] = true;
    });
  });

  // 姓名：通讯录 → 教师名单 → 老师手填（只有前两个都没有时才看网页送来的姓名；通讯录有快取，这里通常不会再查一次）
  const dirName = directoryName_(c.email);
  let name = dirName || teacherName_(c.email);
  const nameSource = dirName ? NAME_SOURCE.DIRECTORY : NAME_SOURCE.SELF;
  if (!name) name = cleanText_(req.name, LIMITS.NAME, '你的姓名', true);

  const tempId = tempFolder_().getId();

  return withLock_(function () {
    const again = cache.get(finKey);
    if (again) return { id: JSON.parse(again).id, repeated: true };
    const now = new Date();
    const year = yearOf_(now);
    requireYearOpen_(year);

    // 核对每一个暂存文件：还在暂存文件夹、属于当前使用者、而且是同一个 token（在锁里面核对，避免同一批送两次）
    const files = photos.map(function (p) {
      return {
        photo: verifyTempFile_(p.photoId, c.email, token, 'photo', tempId),
        thumb: verifyTempFile_(p.thumbId, c.email, token, 'thumb', tempId)
      };
    });

    const table = readTable_(SHEETS.COMPLAINTS);
    const props = PropertiesService.getScriptProperties();
    const seqKey = 'SEQ_' + year;
    const sameYear = table.rows.filter(function (r) { return String(r['学年']) === String(year); })
      .map(function (r) { return String(r['编号']); });
    const seq = nextSeq_(props.getProperty(seqKey), sameYear);
    const id = formatId_(s.ID_PREFIX, year, seq);

    const folder = evidenceFolder_(year, type, unit.name);
    const thumbs = thumbFolder_(year);
    const tempFolder = DriveApp.getFolderById(tempId);
    const moved = [];
    const photoRows = [];
    try {
      files.forEach(function (f, i) {
        const n = i + 1;
        const fileName = photoFileName_(id, unit.name, n);
        moved.push({ file: f.photo, name: f.photo.getName(), desc: f.photo.getDescription() });
        f.photo.moveTo(folder);
        f.photo.setName(fileName).setDescription(id);
        moved.push({ file: f.thumb, name: f.thumb.getName(), desc: f.thumb.getDescription() });
        f.thumb.moveTo(thumbs);
        f.thumb.setName(safeFileName_(id + '_' + n + '_缩图') + '.jpg').setDescription(id);
        photoRows.push({
          '编号': id, '序号': n, 'Drive文件ID': f.photo.getId(), '文件名': fileName,
          '缩图文件ID': f.thumb.getId(), '大小KB': Math.round(f.photo.getSize() / 1024), '上传时间': now
        });
      });
    } catch (err) {
      // 移动途中失败：把已经移动的文件放回暂存（恢复原名和记录），这则不建记录、不用掉编号
      moved.forEach(function (m) {
        try { m.file.moveTo(tempFolder); m.file.setName(m.name).setDescription(m.desc); } catch (e) { console.error('回滚失败：' + m.file.getId()); }
      });
      console.error('定稿失败：' + err.stack);
      throw userError_('保存照片时出错，这次没有提交成功，请再按一次「提交」。原因：' + err.message);
    }

    appendRows_(table, [{
      '编号': id, '学年': year, '提交时间': now, '投诉者邮箱': c.email, '投诉者姓名': name,
      '对象类型': type, '对象名称': unit.name, '投诉事项': content, '照片数': files.length,
      '证据文件夹URL': folder.getUrl(), '状态': STATUS.VALID, '内部备注': '', '作废原因': '',
      '撤回时间': '', '最后修改人': c.email, '最后修改时间': now
    }]);
    appendRows_(readTable_(SHEETS.PHOTOS), photoRows);
    props.setProperty(seqKey, String(seq));

    // 教师名单：没有就记进去；通讯录的姓名和名单上的不一样，顺便更新成通讯录的（名单只是通讯录查不到时的退路）
    const t = readTable_(SHEETS.TEACHERS);
    const mine = t.rows.filter(function (r) { return normEmail_(r['邮箱']) === c.email; })[0];
    if (!mine) {
      appendRows_(t, [{ '邮箱': c.email, '姓名': name, '来源': nameSource, '加入时间': now }]);
      log_(c.email, '名单·教师', '', (nameSource === NAME_SOURCE.DIRECTORY ? '通讯录姓名：' : '自填姓名：') + name);
    } else if (dirName && String(mine['姓名']) !== dirName) {
      const old = String(mine['姓名']);
      mine['姓名'] = dirName;
      mine['来源'] = NAME_SOURCE.DIRECTORY;
      updateRow_(t, mine);
      log_(c.email, '名单·教师', '', c.email + ' 姓名按通讯录更新：' + old + ' → ' + dirName);
    }
    log_(c.email, '提交', id, type + '「' + unit.name + '」，照片 ' + files.length + ' 张');
    cache.put(finKey, JSON.stringify({ id: id, email: c.email }), FINAL_CACHE_SEC);
    return { id: id };
  });
}

/** 我的投诉：只有自己的，新到旧。不含内部备注。 */
function listMyComplaints() {
  const c = ctx_();
  const now = Date.now(), locks = yearLocks_();
  return readTable_(SHEETS.COMPLAINTS).rows
    .filter(function (r) { return normEmail_(r['投诉者邮箱']) === c.email; })
    .map(function (r) {
      const v = complaintView_(r, c.settings, false, now);
      // 本来可以撤回、但那一年锁住：不给按钮，说明原因
      v.lockWhy = v.canWithdraw ? yearLockText_(v.year, locks) : '';
      if (v.lockWhy) v.canWithdraw = false;
      return v;
    })
    .sort(function (a, b) { return b.timeMs - a.timeMs; });
}

/** 老师撤回自己的投诉（在期限内）。 */
function withdrawComplaint(id) {
  const c = ctx_();
  return withLock_(function () {
    const t = readTable_(SHEETS.COMPLAINTS);
    const r = t.rows.filter(function (x) { return String(x['编号']) === String(id); })[0];
    if (!r || normEmail_(r['投诉者邮箱']) !== c.email) throw userError_('找不到这则投诉，或它不是你提交的。');
    if (String(r['状态']) === STATUS.WITHDRAWN) return complaintView_(r, c.settings, false, Date.now());
    requireYearOpen_(complaintYear_(r));
    if (!canWithdraw_(toMs_(r['提交时间']), Date.now(), c.settings.WITHDRAW_DAYS, String(r['状态']))) {
      throw userError_(c.settings.WITHDRAW_DAYS > 0 ? '已经超过撤回期限（提交后 ' + c.settings.WITHDRAW_DAYS + ' 天），不能撤回。' : '目前设置为不能撤回。');
    }
    const now = new Date();
    r['状态'] = STATUS.WITHDRAWN;
    r['撤回时间'] = now;
    r['最后修改人'] = c.email;
    r['最后修改时间'] = now;
    updateRow_(t, r);
    log_(c.email, '撤回', String(id), '');
    return complaintView_(r, c.settings, false, Date.now());
  });
}

/* ======================= 给网页调用（管理员） ======================= */

/** 投诉总览：全部记录（筛选、搜索在网页上做）+ 全部班级学会（含停用的）。 */
function adminListComplaints() {
  const c = adminCtx_();
  const direct = photoDirect_(c);
  const rows = readTable_(SHEETS.COMPLAINTS).rows
    .map(function (r) { return complaintView_(r, c.settings, true, 0, direct); })
    .sort(function (a, b) { return b.timeMs - a.timeMs; });
  const units = unitRows_().map(function (u) {
    return { name: String(u['名称']), type: String(u['类型']), enabled: parseBool_(u['启用']) !== false };
  });
  // 不能改的年份 { '2026': 原因 }：网页先把按钮收起来；真正挡下的是每个写入函数
  const state = yearLocks_(), locks = {};
  rows.forEach(function (v) { const why = locks[v.year] || yearLockText_(v.year, state); if (why) locks[v.year] = why; });
  return { rows: rows, units: units, locks: locks };
}

function adminRow_(t, id) {
  const r = t.rows.filter(function (x) { return String(x['编号']) === String(id); })[0];
  if (!r) throw userError_('找不到编号 ' + id + '。');
  return r;
}

function adminChange_(c, id, fn) {
  return withLock_(function () {
    const t = readTable_(SHEETS.COMPLAINTS);
    const r = adminRow_(t, id);
    requireYearOpen_(complaintYear_(r));
    const now = new Date();
    fn(r, c);
    r['最后修改人'] = c.email;
    r['最后修改时间'] = now;
    updateRow_(t, r);
    return complaintView_(r, c.settings, true, 0, photoDirect_(c));
  });
}

/** 改内部备注。 */
function adminSetNote(id, note) {
  const c0 = adminCtx_();
  const n = cleanText_(note, LIMITS.NOTE, '内部备注', false);
  return adminChange_(c0, id, function (r, c) {
    const old = String(r['内部备注'] || '');
    if (old === n) return;
    r['内部备注'] = n;
    log_(c.email, '改备注', String(id), '旧：' + (old || '（空）') + '；新：' + (n || '（空）'));
  });
}

/** 作废（必须填原因，原因写进日志）。只有「有效」的可以作废。 */
function adminVoid(id, reason) {
  const c0 = adminCtx_();
  const why = cleanText_(reason, LIMITS.REASON, '作废原因', true);
  return adminChange_(c0, id, function (r, c) {
    if (String(r['状态']) !== STATUS.VALID) throw userError_('只有「有效」的记录可以作废（目前是「' + r['状态'] + '」）。');
    r['状态'] = STATUS.VOID;
    r['作废原因'] = why;
    log_(c.email, '作废', String(id), '原因：' + why);
  });
}

/** 恢复已作废的记录。 */
function adminRestore(id) {
  return adminChange_(adminCtx_(), id, function (r, c) {
    if (String(r['状态']) !== STATUS.VOID) throw userError_('只有「已作废」的记录可以恢复（目前是「' + r['状态'] + '」）。');
    r['状态'] = STATUS.VALID;
    log_(c.email, '恢复', String(id), '原作废原因：' + (r['作废原因'] || ''));
    r['作废原因'] = '';
  });
}

/**
 * 永久删除一则投诉（管理员，例如清掉测试投诉）。维护者定（2026-12-14）。
 *  - 必须填原因，而且要再打一次编号确认。
 *  - 删掉「投诉记录」和「照片」表里的行；照片和缩图放进 Drive 回收站（30 天内可以还原）。
 *  - 操作日志保留一笔「删除」：对象、投诉者、提交时间、照片数、原因（不含投诉内容）。
 *  - 编号不会重用（下一个编号仍按计数器往下排）。
 */
function adminDeleteComplaint(id, confirmId, reason) {
  const c = adminCtx_();
  const why = cleanText_(reason, LIMITS.REASON, '删除原因', true);
  const bad = checkDeleteConfirm_(id, confirmId);
  if (bad) throw userError_(bad);
  return withLock_(function () {
    const t = readTable_(SHEETS.COMPLAINTS);
    const r = adminRow_(t, id);
    requireYearOpen_(complaintYear_(r));
    const pt = readTable_(SHEETS.PHOTOS);
    const photos = pt.rows.filter(function (p) { return String(p['编号']) === String(id); });

    let trashed = 0;
    const failed = [];
    photos.forEach(function (p) {
      [p['Drive文件ID'], p['缩图文件ID']].forEach(function (fid) {
        if (!fid) return;
        try {
          DriveApp.getFileById(String(fid)).setTrashed(true);
          trashed++;
        } catch (e) {
          failed.push(String(fid));
        }
      });
    });

    // 从下往上删行，行号才不会错位
    photos.map(function (p) { return p._row; }).sort(function (a, b) { return b - a; })
      .forEach(function (row) { pt.sheet.deleteRow(row); });
    t.sheet.deleteRow(r._row);

    log_(c.email, '删除', String(id),
      r['对象类型'] + '「' + r['对象名称'] + '」，投诉者 ' + r['投诉者邮箱'] + '，提交于 ' + fmtTime_(r['提交时间']) +
      '，状态 ' + r['状态'] + '，照片 ' + photos.length + ' 张（放进回收站 ' + trashed + ' 个文件' +
      (failed.length ? '，找不到 ' + failed.length + ' 个' : '') + '）。原因：' + why);
    return { id: String(id), trashed: trashed, failed: failed.length };
  });
}
