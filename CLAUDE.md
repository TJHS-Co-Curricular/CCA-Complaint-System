# CLAUDE.md — 班级/学会投诉记录系统（CCA-Complaint-System）

> 通用规范在全局规则（`~/.claude/rules/zhijie-standard/`，Apps Script 项目看 `lang-apps-script.md`），这里**只写本项目特有、或和全局不同的内容**。
> 和全局不同的地方写在「本项目例外」，并说明原因。版本记录见 `CHANGELOG.md`；当前版本见 `apps-script/Config.gs` 的 `APP_VERSION`。
> 本项目 2026-12-14 对齐 `claude-rules/templates/apps-script` 起始包（分支 `align-standard`）。

## 1. 项目一句话

老师用网页提交对班级或学会的投诉（必须附照片），联课活动处**只收集、存档**，不审核、不通知被投诉单位；学年评鉴时管理员用「统计」「导出」取资料。
资料存在独立的 Google Sheet（当数据库，锁死）、照片存在 Google Drive，用 clasp + `push.js` 发布。

## 2. 文件夹

```
push.js              发布（跑测试 → 改版本号、CHANGELOG、README → clasp push → 核对线上版本）
tests/               node --test，只用合成资料
  run_tests.js       测试入口（转呼叫 node --test）
  rules.test.js      起始包的「规矩检查」
  fake-google.js     假的 Sheet（含保护）/ Drive / Cache / Lock
  storage.test.js    完整流程：安装 → 上传 → 定稿 → 撤回 / 作废 / 删除 → 统计 / 导出
  preview.js         用假资料在本机看网页（127.0.0.1:15040）
docs/test-checklist.md   老师 A / 老师 B / 管理员 手动测试清单
apps-script/         ← clasp 的根目录，这里的文件全部会上传到 Google
  .clasp.json        真正的 scriptId（不进 git；只提交 .clasp.json.example）
  appsscript.json    时区、网页应用设置、Drive v3 高级服务、权限范围
  Config.gs          APP_VERSION / APP_DATE（唯一来源）、程序名；Script Properties 设置、系统设置页
  Validate.gs        ★ 纯函数：常量、输入检查、编号、撤回期限、暂存记录核对、CSV、批量解析、设置检查
  Db.gs              Sheet 当数据库：工作表定义、按标题读写、withLock_()、时间格式
  Auth.gs            ctx_() / adminCtx_()：认人、BLOCKED_EMAIL_REGEX、管理员
  Central.gs         统一权限：管理员从「联课处应用中心」读（只读）；接上 / 清空时处理照片文件夹权限
  DriveAccess.gs     管理员的 Drive 查看者权限（不发通知信）
  Directory.gs       查学校 Google 通讯录的姓名（People 进阶服务，缓存 6 小时、钥匙带版本号，出错回 ''）；批量一次读整个通讯录；userLabel_() 页脚登入者
  Photos.gs          暂存上传、核对、文件夹、缩图 / 大图、清理暂存
  Complaints.gs      定稿提交、我的投诉、撤回、总览、备注、作废 / 恢复、永久删除
  Lists.gs           班级学会、教师、管理员名单（批量：整批写或整批不写）
  Stats.gs           统计、导出 CSV
  AuditLog.gs        操作日志
  Setup.gs           setup()：建表、补标题和设置、第一位管理员、触发器、锁工作表（可重复执行）
  Main.gs            doGet()、include_()
  Theme.html         颜色变量（规范名字）、深色模式三段、全部样式
  Page*.html         老师页 / 管理页（?page=admin）/ 没有权限
  Js*.html           前端逻辑（命名空间 App，所有后端呼叫经过 App.api）
```

- 数据流：Photos / Complaints（读写）→ Validate（规则）→ 网页；网页筛选和导出共用同一组编号（导出送的是网页上筛选出来的编号清单），所以两边一定一样。

## 3. 部署

| 部署 | 执行身份 | 访问 | 网址 |
|---|---|---|---|
| 老师页 + 管理页（`?page=admin`） | 我（联课处公用账号） | 学校网域 | 只有一个正式部署（2026-12-14 是 `@7 - v1.2.0`），另有编辑器自带的 `@HEAD` 测试部署 |

- 发布：`node push.js "标题"`，再到「管理部署 › 编辑 › 新版本」。不要 `clasp deploy`、不要新建部署。
- 定时触发器：`cleanupTempUploads`（每天凌晨 3 点，`setup()` 安装）——**函数名不能改**。
- `setup()` 在 Apps Script 编辑器手动执行（只有部署者本人可以）。
- 权限（scope）：`spreadsheets`、`drive`、`userinfo.email`、`script.scriptapp`、`directory.readonly`（2026-12-17 加，带出姓名用）。改了要用 `push.js --manifest`，再执行一次 `setup()` 授权。

## 4. 已确认的规则

| 项目 | 决定 | 来源 |
|---|---|---|
| 谁可以提交 | 网域内任何人（被 BLOCKED_EMAIL_REGEX 挡住的除外）；名单上没有的人自己填姓名，记进教师表（来源 = 自填） | 维护者定（2026-12-14） |
| 姓名 | **一律按邮箱从学校 Google 通讯录取**（People API `searchDirectoryPeople`，只认邮箱完全一样的人；批量超过 20 人用 `listDirectoryPeople` 一次读完）。老师提交：查得到就固定、不能改（来源 `Google通讯录`）→ 查不到用教师名单 → 都没有才手填（`自填`）；名单上的姓名和通讯录不同，提交时顺便更新并记日志。管理员新增教师 / 管理员只填邮箱，查不到才手填；批量贴上可以只写邮箱，查不到又没写姓名的新老师整批不写，已在名单的保留原来的姓名。查不到 / 出错不报错、不挡网页 | lang-apps-script 第 8 节，维护者定（2026-12-18），取代 2026-12-17 的「可以改」 |
| 页脚登入者 | 每个页面（老师页、管理页、没有权限的页）页脚「登入者：姓名(电邮)」在 © 上面，`doGet` 用 `userLabel_()` 算好放进模板；姓名：通讯录 → 教师 / 管理员表 → 只显示电邮。顶栏不放名字 | lang-apps-script 第 8 节，维护者定（2026-12-17） |
| 挡下的讯息 | 非管理员：「这个页面 / 动作只有管理员能用。」（`ADMIN_ONLY_MSG`）；拿不到邮箱：「请先用学校 Google 账号登入。」 | lang-apps-script 第 2 节，维护者定（2026-12-18） |
| 年份 | 公历年（编号和照片文件夹都用） | 维护者定（2026-12-14） |
| 时区 | Asia/Kuala_Lumpur | 维护者定（2026-12-14） |
| 撤回期限 | 从提交时间算起满 `WITHDRAW_DAYS` × 24 小时；0 = 不能撤回 | 维护者定（2026-12-14） |
| 上传流程 | 先暂存，全部成功后定稿才发编号 | 维护者定（2026-12-14） |
| HEIC | 用 heic2any，从 CDN 按需加载 | 维护者定（2026-12-14） |
| 统一权限 | 全局规范 `lang-apps-script-permission.md`，代码 `complaint`（`Central.gs`）。Script Property `CENTRAL_PERM_URL` 有填 = 管理员只看应用中心，最多 1 分钟生效；「管理员」表和 `BOOTSTRAP_ADMIN` 留着不用。空白 = 照旧。只有系统账号（部署者）能填，他固定是管理员。读不到不退回旧名单，老师提交照常 | 维护者定（2026-12-18） |
| 照片只经过网页看 | 接上统一权限后：移除管理员在根文件夹的查看者权限、以后不再加；网页不给 Drive 链接（`photoDirect_`，只有系统账号有），导出的「证据文件夹」空白、「照片链接」改成 `?page=admin&id=编号`。清空网址 = 照旧名单加回查看者。别人手动给的权限不动，只提醒 | 维护者定（2026-12-18，方案 A） |
| 管理员 Drive 权限（没接上统一权限时） | 加入管理员（或改回）时自动加成根文件夹查看者，停用时一并移除 | 维护者定（2026-12-14） |
| 管理员不删除 | 「管理员」表加「状态」「更新时间」栏（旧表第一次用到时自动补，`Db.gs` 的 `autoAdd`）；不要的人改「停用」，可以「改回」；停用前网页再问一次；不能停用自己、不能停用最后一位；网页送打开时的旧状态，别人刚改过就挡下；日志写「邮箱：管理员 → 停用」 | lang-apps-script 第 9 节，维护者定（2026-12-18） |
| 永久删除投诉 | 管理员可以在投诉详情永久删除（清测试 / 误交）：要填原因、再打一次编号确认；照片放进 Drive 回收站；日志保留一笔（不含投诉内容）；编号不重用 | 维护者定（2026-12-14），取代原需求「记录不做真正的删除」 |
| 对象名称 | 普通下拉选单（先选类型），不用搜索框 | 维护者定（2026-12-14） |
| 统计 | 只算「有效」 | 需求文件（2026-12-14） |
| 工作表锁住 | `setup()` 锁住全部工作表，只有部署者能直接改 | 维护者定（2026-12-14，对齐规范） |
| 批量贴上 | 有一行不对就整批不写 | 维护者定（2026-12-14，对齐规范） |
| 顶部导航列 | 方案甲：一排「提交投诉 · 我的投诉 · 管理」，「管理」排最后、只有管理员的网页里才有（`doGet` 按 `isAdmin` 决定，不靠前端隐藏）、同一个分页打开；管理页里面再分投诉总览 / 统计 / 名单管理 / 系统设置 / 操作日志。网址 `?tab=` 指定一打开的分页（`Main.gs` 的 `PAGE_TABS_`） | 70-web-ui 第 6 节；维护者定（2026-12-17，选方案甲） |

### 四项补充安全规则（维护者定 2026-12-14，都有测试锁住）

1. **上传批次 token**：每次提交产生 32 位十六进制 token。暂存文件的 description 记 `上传者邮箱 + token + 种类 + 序号 + 时间`（`makeTempDescriptor_`）。定稿时（在锁里面）逐个核对：还在暂存文件夹、属于当前使用者、同一个 token、种类对（`checkTempDescriptor_`），有一个不合格就整则拒绝。清理暂存也只按这个记录的时间判断，看不懂的不动。→ `tests/temp-upload.test.js`、`tests/storage.test.js`
2. **BLOCKED_EMAIL_REGEX**（Script Properties，系统设置可改，默认 `^a\d+@`，不分大小写）：符合的账号打开网页只看到「本系统仅供教师使用」，**所有后端函数**在 `ctx_()` 就拒绝；教师表（单个新增、批量、自填）和管理员都不能加入这种账号；保存的新正则如果会挡住保存者自己，拒绝保存。→ `tests/permission.test.js`、`tests/validate.test.js`
3. **CSV 公式注入**：以 `= + - @`（以及 Tab、回车）开头的字段前面加 `'`（`csvCell_`）。→ `tests/csv.test.js`
4. **Drive 查看者权限**：用 Drive 高级服务 `Drive.Permissions.create(..., { sendNotificationEmail: false })`，**不准**用 `DriveApp` 的 `addViewer()` / `addEditor()`（会发通知信）。移除时只移除 `reader` 角色，别人手动给的编辑者不动。→ `tests/structure.test.js`

### 领域知识（改代码前必读）

- **撤回、作废只改「状态」**，照片保留。
- **写进 Sheet 的文字一律加 `'`**（`sheetSafe_`）：防公式、防「2-1」被转成日期。所以 Sheet 的栏位格式要保持「自动」，**不要设成「纯文字」**（否则 `'` 会被当成内容）。
- `google.script.run` 不能回传 Date，后端一律先 `fmtTime_()` 变成文字。
- 缩图：上传时浏览器另外产生 400px 缩图，存在 `根/_系统/缩图/年份/`；后端读出来转 base64，CacheService 缓存 6 小时（每项 < 100 KB）。大图不缓存。
- 编号计数器存在 Script Properties `SEQ_<年份>`，发号时再和表里同年最大号比较，取大的。

### 绝对不能改

1. Sheet 的工作表名和标题名（`Db.gs` 的 `SHEETS`）——改了旧资料读不到。要加栏只能加新标题，`setup()` 会补上。
2. 编号格式 `<前缀><年份>-<三位流水号>`，以及 `SEQ_<年份>` 计数器。
3. Script Properties 的键名（`ROOT_FOLDER_ID`、`SPREADSHEET_ID`、`MAX_PHOTOS`、`MIN_PHOTOS`、`WITHDRAW_DAYS`、`SUBMISSION_OPEN`、`ID_PREFIX`、`BLOCKED_EMAIL_REGEX`、`BOOTSTRAP_ADMIN`、`CENTRAL_PERM_URL`）。
4. 暂存文件 description 的格式（`app: 'cca-complaint'`）——改了，未定稿的照片会全部失效。
5. 状态文字：`有效`、`已撤回`、`已作废`；管理员表的「停用」。
6. 触发器函数名 `cleanupTempUploads`；Drive 文件夹名 `_系统/暂存`、`_系统/缩图`；主题偏好的保存键 `cca-theme`。

## 5. 本项目例外

| 和规范不同 | 原因 | 维护者定 |
|---|---|---|
| 身份检查叫 `ctx_()` / `adminCtx_()`（= 起始包的 `requireUser_` / `requireAdmin_`） | 第一版就这样写，规范允许各项目自己取名；`tests/rules.test.js` 按这两个名字检查 | 2026-12-14 |
| 公开函数（名字不以 `_` 结尾、不用 `ctx_()`）：`doGet`（里面调用 `ctx_()` 决定显示哪一页）、`setup`（第一行检查是不是部署者本人）、`cleanupTempUploads`（触发器叫的，检查触发器 ID / 部署者，否则 `adminCtx_()`） | `setup` 要在编辑器的「执行」选单出现，名字不能以 `_` 结尾；触发器函数名不能改 | 2026-12-14 |
| 独立 Sheet（用 `SPREADSHEET_ID` 打开），不是绑定脚本：没有试算表选单、没有「设定」分页；设置放 Script Properties，在管理页「系统设置」改；修改记录的工作表叫「操作日志」 | 第一版的结构；工作表名不能改 | 2026-12-14 |
| 时间存成 Sheet 的日期格式，不是文字 | 旧资料都是日期，改成文字会新旧混在一起；读取一律经过 `fmtTime_()`，Sheet 时区由 `setup()` 固定成学校时区 | 2026-12-14 |
| 照片的文件操作（建、移、改名、读、丢回收站）用 `DriveApp`，只有查看者权限用 Drive 进阶服务 | 改写上传 / 定稿 / 删除整条流程风险高，只能在真的 Google 上测；以后单独做 | 2026-12-14 |
| heic2any 从 jsDelivr CDN 按需加载（只在遇到 HEIC 照片时） | iPhone 照片要转换；放进项目约 1 MB，会拖慢每次打开网页 | 2026-12-14 |
| 会真正删掉行的只有一处：管理员「永久删除」投诉（管理员名单 2026-12-18 起改成「停用」，不删除） | 永久删除见第 4 节 | 2026-12-14 |
| 没有 `cacheBump_()` | 只缓存缩图（内容不会变）和文件夹 ID，资料改了不会过期 | 2026-12-14 |
| 锁用 `LockService.getScriptLock()` | 独立脚本没有绑定的文件，用不了 DocumentLock | 2026-12-14 |
| CHANGELOG 照 push.js 格式 `## 1.7.0（2026-12-18）` + 「- 说明」（全局 30 / lang-apps-script 第 4 节），但保留「## 未发布」：先写在那里的「- …」行由 `push.js` 搬进新版本；1.6.0 以前的旧记录维持旧格式不改 | 旧记录是给老师看过的，改格式没有好处；测试只检查 1.6.0 以后 | 2026-12-18 |
| 管理员名单放在管理页「名单管理」分页（和班级学会、教师一起），不在「系统设置」；表名「管理员」「教师」，不是「设定_人员」；第一位管理员靠 Script Properties `BOOTSTRAP_ADMIN`；「系统账号」= 部署者，不是试算表拥有者 | 工作表名和 Script Properties 键名在「绝对不能改」名单；独立 Sheet 的拥有者不一定是部署者 | 2026-12-18 |
| 管理员名单没有「备注」栏、不能整批改 | 一次改一位已经够用；要加时另外问维护者 | 2026-12-18 |
| 测试用 `node --test`（`tests/*.test.js`），`tests/run_tests.js` 只转呼叫它 | 全局 60 规定 Node 用 `node --test` | 2026-12-14 |
| `JsPhoto.html` 写死 `#ffffff` | 截图转 JPEG 时画布底色要真的白色，是照片内容不是界面颜色 | 2026-12-14 |
| 本机预览用端口 15040 | 维护者电脑的 5040 被 Windows 服务占用；只是开发工具，不是交付物 | 2026-12-14 |
| 导航列最后的入口叫「管理」，不叫「系统设定」 | 管理页除了系统设置，还有投诉总览、统计、名单管理、操作日志；入口位置和外观照规范 | 2026-12-17（方案甲） |
| 用「系统设置」，不用规范 70 / lang-apps-script 写的「系统设定」 | 00 第 6 节用词表规定用「设置」；页面一直叫「系统设置」 | 2026-12-17 |
| 学会名单从应用中心读（`unitRows_`、`clubsCentral_`），班级留在本系统 | 照名称对照，因为投诉记录存的是名称；读不到照用上一次的；管理员按一次才生效 | 2026-12-18 |

## 6. 待确认

- 班级学会改名后，旧记录要不要跟着改名（目前不改，统计会分开算新旧名称）。
- 网页图示（`setFaviconUrl`）：等维护者提供图标图片后，再加「网页图示」设置和 `assets/` 文件夹。
