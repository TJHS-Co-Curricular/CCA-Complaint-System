/**
 * DriveAccess.gs — 管理员的 Drive「查看者」权限（照片根文件夹）。接上统一权限后不再加（Central.gs：照片只经过网页看）。
 * 用 Drive 高级服务（v3），设 sendNotificationEmail=false，不会发通知信。
 * 不要改用 DriveApp 的 addViewer()：它会发通知信（tests/structure.test.js 会检查）。
 */

function listPermissions_(fileId) {
  const out = [];
  let pageToken = null;
  do {
    const res = Drive.Permissions.list(fileId, {
      fields: 'nextPageToken,permissions(id,type,role,emailAddress)',
      supportsAllDrives: true,
      pageToken: pageToken || undefined
    });
    (res.permissions || []).forEach(function (p) { out.push(p); });
    pageToken = res.nextPageToken;
  } while (pageToken);
  return out;
}

/** 把 email 加成文件夹的查看者。已经有权限（任何角色）就不动。回传 { ok, note }。 */
function grantViewer_(folderId, email) {
  const e = normEmail_(email);
  if (!folderId || !e) return { ok: false, note: '没有根文件夹或邮箱' };
  if (e === normEmail_(Session.getEffectiveUser().getEmail())) return { ok: true, note: '部署者本来就有权限' };
  try {
    const has = listPermissions_(folderId).some(function (p) { return p.type === 'user' && normEmail_(p.emailAddress) === e; });
    if (has) return { ok: true, note: '原本已有权限，没有改动' };
    Drive.Permissions.create({ type: 'user', role: 'reader', emailAddress: e }, folderId, {
      sendNotificationEmail: false,
      supportsAllDrives: true
    });
    return { ok: true, note: '已加为查看者（不发通知信）' };
  } catch (err) {
    return { ok: false, note: '加查看者失败：' + err.message };
  }
}

/** 移除 email 的「查看者」权限。如果他是编辑者 / 拥有者（别人手动给的），不动，只提示。 */
function revokeViewer_(folderId, email) {
  const e = normEmail_(email);
  if (!folderId || !e) return { ok: false, note: '没有根文件夹或邮箱' };
  try {
    const mine = listPermissions_(folderId).filter(function (p) { return p.type === 'user' && normEmail_(p.emailAddress) === e; });
    if (!mine.length) return { ok: true, note: '本来就没有权限' };
    const notes = [];
    mine.forEach(function (p) {
      if (p.role === 'reader') {
        Drive.Permissions.remove(folderId, p.id, { supportsAllDrives: true });
        notes.push('已移除查看者权限');
      } else {
        notes.push('他是「' + p.role + '」，不是本系统加的查看者，没有移除，请到 Drive 手动处理');
      }
    });
    return { ok: true, note: notes.join('；') };
  } catch (err) {
    return { ok: false, note: '移除查看者失败：' + err.message };
  }
}

/** 把所有管理员都加成 folderId 的查看者（换根文件夹、setup() 时用）。 */
function syncAllAdminsViewer_(folderId, operator) {
  const failed = [];
  Object.keys(adminSet_()).forEach(function (email) {
    const r = grantViewer_(folderId, email);
    log_(operator, 'Drive权限', '', email + '：' + r.note);
    if (!r.ok) failed.push(email);
  });
  return { failed: failed };
}
