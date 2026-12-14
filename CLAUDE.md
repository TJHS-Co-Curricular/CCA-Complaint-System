# CLAUDE.md — 班级/学会投诉记录系统（CCA-Complaint-System）

> 通用规范在全局规则（`~/.claude/rules/zhijie-standard/`），这里**只写本项目特有、或和全局不同的内容**。
> 版本记录见 `CHANGELOG.md`；当前版本见 `src/Version.gs` 的 `APP_VERSION`。

## 1. 项目一句话

老师在网页上提交对班级或学会的投诉（必须附照片），联课活动处**只收集、存档**，不审核、不通知被投诉单位；学年评鉴时管理员用「统计」「导出」取资料。
用 Google Apps Script 网页应用 + Google Sheet（数据库）+ Google Drive（照片）。

## 2. 技术栈

| 项目 | 内容 |
|---|---|
| 平台 | Google Apps Script（V8），网页应用：执行身份 = 部署者（联课处公用账号），访问 = 学校网域 |
| 部署 | `clasp push`（`rootDir = src`），真正的 `.clasp.json` 不进 git，只有 `.clasp.json.example` |
| 高级服务 | Drive API v3（只用来管理根文件夹的查看者权限、检查根文件夹） |
| 前端 | HtmlService 模板 + 原生 JS（命名空间 `App`），手写 CSS，不用框架和 CSS 库 |
| 外网资源 | 只有 heic2any（jsDelivr CDN），而且**只在遇到 HEIC 照片时才加载** |
| 测试 | `node --test tests/`（零依赖，把 `src/*.gs` 载入 vm，用假的 Apps Script 服务） |

## 3. 目录结构

```
src/                 ← clasp 只推送这个文件夹
  appsscript.json    时区、网页应用设置、Drive v3 高级服务、权限范围
  Version.gs         APP_VERSION（唯一来源）
  Validate.gs        ★ 纯函数：常量、输入检查、编号、撤回期限、暂存记录核对、CSV、批量解析、设置检查
  Db.gs              Sheet 当数据库：工作表定义、按标题读写、withLock_()、时间格式
  Config.gs          Script Properties 设置、验证根文件夹 / Sheet、系统设置页
  Auth.gs            ctx_() / adminCtx_()：认人、BLOCKED_EMAIL_REGEX、管理员
  DriveAccess.gs     管理员的 Drive 查看者权限（不发通知信）
  Photos.gs          暂存上传、核对、文件夹、缩图 / 大图、清理暂存
  Complaints.gs      定稿提交、我的投诉、撤回、总览、备注、作废 / 恢复
  Lists.gs           班级学会、教师、管理员名单
  Stats.gs           统计、导出 CSV
  AuditLog.gs        操作日志
  Setup.gs           setup()（第一次安装，可重复执行）
  Main.gs            doGet()、include()
  Page*.html         页面；Css.html；Js*.html（前端逻辑）
tests/               node --test（只用合成资料）
docs/test-checklist.md   老师 A / 老师 B / 管理员 手动测试清单
```

- 后端函数：名字**不以 `_` 结尾**的才是给网页调用的 API；内部函数一律 `_` 结尾（Apps Script 不让网页调用 `_` 结尾的函数）。
- 数据流：Photos/Complaints（读写）→ Validate（规则）→ 网页；网页筛选和导出共用同一组编号（导出送的是网页上筛选出来的编号清单），所以两边一定一样。

## 4. 领域知识（改代码前必读）

- **撤回、作废只改「状态」**，照片保留。会真正删掉行的只有两处：管理员的「永久删除」投诉（`adminDeleteComplaint`，照片放进 Drive 回收站），以及移除管理员。
- **写进 Sheet 的文字一律加 `'`**（`sheetSafe_`）：防公式、防「2-1」被转成日期。所以 Sheet 的栏位格式要保持「自动」，**不要设成「纯文字」**（否则 `'` 会被当成内容）。
- 读表按**标题名**找栏，老师挪动栏的顺序没关系；改标题名会出错。
- `google.script.run` 不能回传 Date，后端一律先 `fmtTime_()` 变成文字。
- 缩图：上传时浏览器另外产生 400px 缩图，存在 `根/_系统/缩图/年份/`；后端读出来转 base64，CacheService 缓存 6 小时（每项 < 100 KB）。大图不缓存。
- 编号计数器存在 Script Properties `SEQ_<年份>`，发号时再和表里同年最大号比较，取大的。
- 时间、年份一律用 `appsscript.json` 的时区（Asia/Kuala_Lumpur）。

## 5. 已确认的规则

| 项目 | 决定 | 来源 |
|---|---|---|
| 谁可以提交 | 网域内任何人（被 BLOCKED_EMAIL_REGEX 挡住的除外）；名单上没有的人自己填姓名，记进教师表（来源 = 自填） | 维护者定（2026-12-14） |
| 年份 | 公历年（编号和照片文件夹都用） | 维护者定（2026-12-14） |
| 时区 | Asia/Kuala_Lumpur | 维护者定（2026-12-14） |
| 撤回期限 | 从提交时间算起满 `WITHDRAW_DAYS` × 24 小时；0 = 不能撤回 | 维护者定（2026-12-14） |
| 上传流程 | 先暂存，全部成功后定稿才发编号 | 维护者定（2026-12-14） |
| HEIC | 用 heic2any，从 CDN 按需加载 | 维护者定（2026-12-14） |
| 管理员 Drive 权限 | 加入管理员时自动加成根文件夹查看者，移除时一并移除 | 维护者定（2026-12-14） |
| 永久删除投诉 | 管理员可以在投诉详情永久删除（清测试 / 误交）：要填原因、再打一次编号确认；照片放进 Drive 回收站；日志保留一笔（不含投诉内容）；编号不重用 | 维护者定（2026-12-14），取代原需求「记录不做真正的删除」 |
| 对象名称 | 普通下拉选单（先选类型），不用搜索框 | 维护者定（2026-12-14） |
| 统计 | 只算「有效」 | 需求文件（2026-12-14） |
| 班级学会改名 | 只改名单，旧记录保留原名称 | 维护者的解读，待确认 |

### 四项补充安全规则（维护者定 2026-12-14，都有测试锁住）

1. **上传批次 token**：每次提交产生 32 位十六进制 token。暂存文件的 description 记 `上传者邮箱 + token + 种类 + 序号 + 时间`（`makeTempDescriptor_`）。定稿时（在锁里面）逐个核对：还在暂存文件夹、属于当前使用者、同一个 token、种类对（`checkTempDescriptor_`），有一个不合格就整则拒绝。清理暂存也只按这个记录的时间判断，看不懂的不动。→ `tests/temp-upload.test.js`
2. **BLOCKED_EMAIL_REGEX**（Script Properties，系统设置可改，默认 `^a\d+@`，不分大小写）：符合的账号打开网页只看到「本系统仅供教师使用」，**所有后端函数**在 `ctx_()` 就拒绝；教师表（单个新增、批量、自填）和管理员都不能加入这种账号；保存的新正则如果会挡住保存者自己，拒绝保存。→ `tests/permission.test.js`、`tests/validate.test.js`
3. **CSV 公式注入**：以 `= + - @`（以及 Tab、回车）开头的字段前面加 `'`（`csvCell_`）。→ `tests/csv.test.js`
4. **Drive 查看者权限**：用 Drive 高级服务 `Drive.Permissions.create(..., { sendNotificationEmail: false })`，**不准**用 `DriveApp` 的 `addViewer()` / `addEditor()`（会发通知信）。移除时只移除 `reader` 角色，别人手动给的编辑者不动。→ `tests/structure.test.js`

**还没得到答复的：**
- 班级学会改名后，旧记录要不要跟着改名（目前不改，统计会分开算新旧名称）。

## 6. 本项目例外（和全局规则不同的地方）

- **不是 exe、不开本机服务器**：Apps Script 网页应用，部署在 Google。全局的 F1 启动横幅、端口、`config.ini`、`logs/` 文件夹、打包脚本都不适用。
- **设置放 Script Properties**，不是 `config/config.ini`（Apps Script 没有本地文件）；在 Admin「系统设置」页修改，保存前全部验证。
- **日志**：操作日志写在 Sheet「操作日志」；程序错误用 `console.error`（Apps Script 的执行记录）。
- **外网**：heic2any 从 CDN 按需加载（维护者定 2026-12-14），其余不连外网资源。
- **测试**：`node --test`（Node 内建），不是 Python unittest。
- 没有 `Result/`、`data/`：资料在 Google Sheet 和 Drive，不在本机。

## 7. 绝对不能改

1. Sheet 的工作表名和标题名（`Db.gs` 的 `SHEETS`）——改了旧资料读不到。要加栏只能加新标题，`setup()` 会补上。
2. 编号格式 `<前缀><年份>-<三位流水号>`，以及 `SEQ_<年份>` 计数器。
3. Script Properties 的键名（`ROOT_FOLDER_ID` 等）。
4. 暂存文件 description 的格式（`app: 'cca-complaint'`）——改了，未定稿的照片会全部失效。
5. 状态文字：`有效`、`已撤回`、`已作废`。
