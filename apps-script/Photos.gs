/**
 * Photos.gs — 照片：暂存上传、核对暂存文件、文件夹、读缩图 / 原图、清理暂存。
 *
 * 上传流程（「先暂存，后定稿」）：
 *   1. 网页产生一个「上传批次 token」（32 位十六进制）。
 *   2. 每张照片调用一次 uploadTempPhoto()：原图（长边 1600px）+ 缩图（长边 400px）
 *      存进 根/_系统/暂存/，文件的 description 记下 上传者邮箱、token、种类、序号、时间。
 *   3. 全部成功后调用 submitComplaint()（Complaints.gs）：核对每个暂存文件都属于
 *      当前使用者和同一个 token，才发编号、移到正式文件夹、写记录。
 *   4. 没定稿的暂存文件，每天的清理（cleanupTempUploads）按 description 的时间放进回收站。
 */

const SYS_FOLDER = '_系统';
const TEMP_FOLDER = '暂存';
const THUMB_FOLDER = '缩图';
const THUMB_CACHE_SEC = 6 * 60 * 60;

/** 找子文件夹，没有就建（在锁里面建，避免两个人同时建出两个同名文件夹）。 */
function childFolder_(parent, name) {
  const cache = CacheService.getScriptCache();
  const key = 'fld_' + parent.getId() + '_' + Utilities.base64EncodeWebSafe(name);
  const cached = cache.get(key);
  if (cached) {
    try {
      const f = DriveApp.getFolderById(cached);
      if (!f.isTrashed()) return f;
    } catch (e) { /* 被删了，重新找 */ }
  }
  const found = function () {
    const it = parent.getFoldersByName(name);
    while (it.hasNext()) {
      const f = it.next();
      if (!f.isTrashed()) return f;
    }
    return null;
  };
  let f = found();
  if (!f) {
    f = withLock_(function () { return found() || parent.createFolder(name); });
  }
  cache.put(key, f.getId(), 21600);
  return f;
}

function rootFolder_() {
  const id = getSettings_().ROOT_FOLDER_ID;
  if (!id) throw userError_('系统尚未设置照片文件夹（ROOT_FOLDER_ID）。请联络联课处。');
  try {
    return DriveApp.getFolderById(id);
  } catch (e) {
    throw userError_('打不开照片根文件夹。原因：' + e.message + '。请：管理员检查 ROOT_FOLDER_ID。');
  }
}

function tempFolder_() {
  return childFolder_(childFolder_(rootFolder_(), SYS_FOLDER), TEMP_FOLDER);
}

function thumbFolder_(year) {
  return childFolder_(childFolder_(childFolder_(rootFolder_(), SYS_FOLDER), THUMB_FOLDER), String(year));
}

/** 正式照片文件夹：根 / 年份 / 班级|学会 / 对象名称 */
function evidenceFolder_(year, type, target) {
  return childFolder_(childFolder_(childFolder_(rootFolder_(), String(year)), type), safeFileName_(target));
}

/** base64 → JPEG blob，检查大小和格式。 */
function jpegBlob_(b64, maxLen, name, label) {
  const s = stripJpegDataUrl_(b64);
  if (!s) throw userError_(label + '是空的，请重新选择照片。');
  if (s.length > maxLen) throw userError_(label + '太大（压缩后仍超过 ' + Math.round(maxLen * 3 / 4 / 1024 / 1024 * 10) / 10 + ' MB）。');
  let bytes;
  try {
    bytes = Utilities.base64Decode(s);
  } catch (e) {
    throw userError_(label + '数据坏了，请重新选择照片。');
  }
  if (!isJpegBytes_(bytes)) throw userError_(label + '不是 JPEG 图片。只接受照片。');
  return Utilities.newBlob(bytes, 'image/jpeg', name);
}

function fileInFolder_(file, folderId) {
  const it = file.getParents();
  while (it.hasNext()) if (it.next().getId() === folderId) return true;
  return false;
}

/**
 * 核对一个暂存文件：在暂存文件夹里、没在回收站、description 记的是 这个使用者 + 这个 token + 这个种类。
 * 不合格就抛出错误（整则提交被拒绝）。
 */
function verifyTempFile_(fileId, email, token, kind, tempFolderId) {
  let file;
  try {
    file = DriveApp.getFileById(String(fileId || ''));
  } catch (e) {
    throw userError_('找不到上传的照片，请重新上传。');
  }
  if (file.isTrashed() || !fileInFolder_(file, tempFolderId)) throw userError_('照片已经被处理或清理，请重新上传。');
  const reason = checkTempDescriptor_(file.getDescription(), email, token, kind);
  if (reason) throw userError_('照片核对不通过：' + reason + '。');
  return file;
}

/** 读文件 → data URL（给网页的 <img> 用）。 */
function fileDataUrl_(fileId) {
  const blob = DriveApp.getFileById(fileId).getBlob();
  return 'data:' + (blob.getContentType() || 'image/jpeg') + ';base64,' + Utilities.base64Encode(blob.getBytes());
}

/** 缩图：先看缓存，再读缩图文件；没有缩图文件时用 Drive 自动产生的缩图。 */
function thumbDataUrl_(thumbId, photoId) {
  const cache = CacheService.getScriptCache();
  const key = 'th_' + (thumbId || photoId);
  const hit = cache.get(key);
  if (hit) return hit;
  let url = '';
  try {
    if (thumbId) url = fileDataUrl_(thumbId);
    else {
      const t = DriveApp.getFileById(photoId).getThumbnail();
      if (t) url = 'data:image/png;base64,' + Utilities.base64Encode(t.getBytes());
    }
  } catch (e) {
    console.warn('读缩图失败：' + (thumbId || photoId) + '，' + e.message);
    return '';
  }
  if (url && url.length < 95000) cache.put(key, url, THUMB_CACHE_SEC);   // CacheService 每项上限 100 KB
  return url;
}

/** 照片表：编号 → [照片行]（按序号排序）。 */
function photosById_() {
  const map = {};
  readTable_(SHEETS.PHOTOS).rows.forEach(function (r) {
    const id = String(r['编号']);
    (map[id] = map[id] || []).push(r);
  });
  Object.keys(map).forEach(function (k) { map[k].sort(function (a, b) { return a['序号'] - b['序号']; }); });
  return map;
}

/** 找投诉记录，并检查当前使用者能不能看：本人或管理员。 */
function complaintForViewer_(c, id) {
  const row = readTable_(SHEETS.COMPLAINTS).rows.filter(function (r) { return String(r['编号']) === String(id); })[0];
  if (!row) throw userError_('找不到编号 ' + id + '。');
  if (!c.isAdmin && normEmail_(row['投诉者邮箱']) !== c.email) throw userError_('没有权限查看这则投诉。');
  return row;
}

/** 暂存文件夹的状况（系统设定页显示）。 */
function tempStatus_() {
  const it = tempFolder_().getFiles();
  const now = Date.now();
  let total = 0, expired = 0, unknown = 0;
  while (it.hasNext()) {
    const f = it.next();
    total++;
    const d = f.getDescription();
    if (!parseTempDescriptor_(d)) unknown++;
    else if (isTempExpired_(d, now)) expired++;
  }
  return { total: total, expired: expired, unknown: unknown };
}

/* ======================= 给网页调用 ======================= */

/**
 * 上传一张照片到暂存（老师页面）。
 * req = { token, seq, photo: dataURL/base64, thumb: dataURL/base64 }
 * 回传 { photoId, thumbId, sizeKb }
 */
function uploadTempPhoto(req) {
  const c = ctx_();
  if (!c.settings.SUBMISSION_OPEN) throw userError_('目前暂停提交投诉。');
  requireYearOpen_(yearOf_(new Date()));   // 先挡下，不要让老师传完照片才知道
  req = req || {};
  const token = String(req.token || '');
  if (!TOKEN_RE.test(token)) throw userError_('上传批次编号不对，请重新载入网页再试。');
  const seq = parseInt(req.seq, 10);
  if (!(seq >= 1 && seq <= c.settings.MAX_PHOTOS)) throw userError_('照片序号不对（最多 ' + c.settings.MAX_PHOTOS + ' 张）。');

  const photo = jpegBlob_(req.photo, LIMITS.PHOTO_B64, 'tmp_' + token + '_' + seq + '.jpg', '第 ' + seq + ' 张照片');
  const thumb = jpegBlob_(req.thumb, LIMITS.THUMB_B64, 'tmp_' + token + '_' + seq + '_thumb.jpg', '第 ' + seq + ' 张缩图');
  const folder = tempFolder_();
  const now = Date.now();
  const pf = folder.createFile(photo).setDescription(makeTempDescriptor_(c.email, token, 'photo', seq, now));
  const tf = folder.createFile(thumb).setDescription(makeTempDescriptor_(c.email, token, 'thumb', seq, now));
  return { photoId: pf.getId(), thumbId: tf.getId(), sizeKb: Math.round(photo.getBytes().length / 1024) };
}

/**
 * 取几则投诉的缩图（老师：只能取自己的；管理员：全部）。
 * 回传 { 编号: [{seq, src}] }
 */
function getThumbs(ids) {
  const c = ctx_();
  ids = (ids || []).map(String).slice(0, LIMITS.THUMBS_PER_CALL);
  const rows = readTable_(SHEETS.COMPLAINTS).rows;
  const allowed = {};
  rows.forEach(function (r) {
    const id = String(r['编号']);
    if (ids.indexOf(id) >= 0 && (c.isAdmin || normEmail_(r['投诉者邮箱']) === c.email)) allowed[id] = true;
  });
  const photos = photosById_();
  const out = {};
  ids.forEach(function (id) {
    if (!allowed[id]) return;
    out[id] = (photos[id] || []).map(function (p) {
      return { seq: p['序号'], src: thumbDataUrl_(String(p['缩图文件ID'] || ''), String(p['Drive文件ID'])) };
    });
  });
  return out;
}

/**
 * 看大图（lightbox 用）。老师只能看自己的。
 * 回传 { src, name, fileUrl（只有能直接打开 Drive 的人，photoDirect_）}
 */
function getPhotoFull(id, seq) {
  const c = ctx_();
  complaintForViewer_(c, id);
  const p = (photosById_()[String(id)] || []).filter(function (x) { return String(x['序号']) === String(seq); })[0];
  if (!p) throw userError_('找不到这张照片。');
  const fileId = String(p['Drive文件ID']);
  let src;
  try {
    src = fileDataUrl_(fileId);
  } catch (e) {
    throw userError_('读不到照片（可能在 Drive 被移动或删除了）。原因：' + e.message);
  }
  return {
    src: src,
    name: String(p['文件名']),
    fileUrl: photoDirect_(c) ? 'https://drive.google.com/file/d/' + fileId + '/view' : ''
  };
}

/** 清理暂存：description 记录的时间超过 24 小时的，放进回收站。每天的触发器和管理员手动都用这个。 */
function cleanupTempUploads(e) {
  // 每天的触发器（核对触发器 ID，网页伪造不了）或部署者本人直接执行；网页上只有管理员可以按
  const fromTrigger = !!(e && e.triggerUid) &&
    ScriptApp.getProjectTriggers().some(function (t) { return t.getUniqueId() === String(e.triggerUid); });
  if (!fromTrigger && !isDeployer_()) adminCtx_();
  const email = currentEmail_();
  const it = tempFolder_().getFiles();
  const now = Date.now();
  let trashed = 0, kept = 0, unknown = 0;
  while (it.hasNext()) {
    const f = it.next();
    const d = f.getDescription();
    if (!parseTempDescriptor_(d)) { unknown++; continue; }
    if (isTempExpired_(d, now)) { f.setTrashed(true); trashed++; } else kept++;
  }
  if (trashed || unknown) {
    log_(email || '(定时)', '清理暂存', '', '放进回收站 ' + trashed + ' 个，未过期 ' + kept + ' 个，无法识别（未处理）' + unknown + ' 个');
  }
  return { trashed: trashed, kept: kept, unknown: unknown };
}
