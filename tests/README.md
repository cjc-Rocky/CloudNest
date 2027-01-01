# 测试说明

## 单元测试

```powershell
npm test
```

使用 Vitest（worker threads 池，无需原生模块）。覆盖范围：

- `media.test.ts`：格式识别、手机文件名时间提取、日分组与展示格式；
- `live-photo.test.ts`：LIVP ZIP 解析、伪扩展名嗅探、静态/动态成员选择、大小拒绝、RGBA 缩放、JPEG/PNG 直通与 HEIC 准备路径；
- `protocol.test.ts`：MCloud 签名固定向量、授权凭据解析与脱敏、二维码凭据 AES 解密；
- `security.test.ts`：公网 HTTPS URL 策略、SSRF/重定向拦截、文件名净化与临时扩展名白名单；
- `cloud-client.test.ts`：个人云地址发现、文件/缩略图分页解析、鉴权失败换票重放、下载直链选择、配额单位、不安全 URL 丢弃；新增旧账号响应不得在新账号上重试/失效的 epoch 隔离测试；
- `library-manager.test.ts`：递归与去重、非媒体过滤、递归开关、颜色稳定、收藏与持久化、刷新失败保留旧内容、切换选区取消旧扫描。
- `calendar.test.ts`：日期键合法性、周一起始月历网格、内容数量映射、闰年与周一开始月份、忽略日期未知组。
- `source-visibility.test.ts`：顶部文件夹开关的逐文件夹开启/关闭、全部关闭与恢复、`null` 全部开启语义、保持源顺序与忽略未知源。
- `zoom.test.ts`：图片查看器缩放上下限、滚轮方向映射（像素/行/页）、鼠标锚点缩放不漂移、平移边界、从 pointerdown 状态计算 1:1 拖动位移（不会跨 pointermove 累加加速）与还原居中。
- `account-password.test.ts`：解锁密码长度与纯空白拒绝、scrypt 随机盐哈希且不保存明文、错误密码/畸形记录与篡改参数拒绝。
- `account-manager.test.ts`：多账号添加后旧账号锁定、正确/错误密码、Windows Hello 验证证明切换、vault 重载持久化、无密码禁止离开、重复账号拒绝、旧 `session.bin` 迁移、退出清空账号、旧账号令牌刷新代次隔离、退出后旧 session 不复活、修改密码需旧密码、连续失败退避。

## 桌面端自动化（开发者）

`tests/plans/*.json` 是主进程内的测试计划：每一步为 `wait` / `eval` / `shot` / `resize` / `quit`。把 `CLOUDNEST_E2E_PLAN` 设为某个计划的绝对路径并启动应用，结果会写到 `CLOUDNEST_E2E_RESULT` 的 JSON Lines 文件，截图由 `webContents.capturePage()` 产生。

演示云盘夹具在 `tests/fixtures/demo-manifest.json` 与 `tests/fixtures/demo-assets/`：

```powershell
$env:CLOUDNEST_DEMO = "1"
$env:CLOUDNEST_USER_DATA = "D:\temp\cloudnest-demo-user"     # 需提前创建该目录
$env:CLOUDNEST_DEMO_MANIFEST = "$PWD\tests\fixtures\demo-manifest.json"
$env:CLOUDNEST_DEMO_ASSETS = "$PWD\tests\fixtures\demo-assets"
$env:CLOUDNEST_E2E_PLAN = "$PWD\tests\plans\demo-flow.json"
$env:CLOUDNEST_E2E_RESULT = "D:\temp\cloudnest-demo-result.jsonl"
npm start
```

- `login.json`：真实二维码登录页，生成二维码、等待轮询并截屏（不会完成登录）。
- `demo-flow.json`：文件夹选择、保存、混合时间线、原图、视频播放、收藏、搜索、递归开关、错误输出为空（退出登录由 account-logout.json 覆盖）。
- `demo-responsive.json`：复用上一次演示账号数据，验证重启持久化与 1080×700 最小窗口。
- `packaged-smoke.json`：用于验证打包后的 `CloudNest.exe` 或便携版。
- `security-ui.json`：验证渲染器隔离、CSP、权限、弹窗与导航限制。
- `live-photo.json`：实况照片专用走查（配合 `tests/fixtures/live-manifest.json` 与 `tests/fixtures/demo-assets/live-demo.livp`）：索引 `.livp`、缩略图、实况角标、自动播放、播完回静态、重播、照片筛选计数。
- `capture-time.json`（配合 `tests/fixtures/capture-time-manifest.json`）：验证 `takenAt` 优先于上传时间和文件名、无 `takenAt` 时回退到云盘/文件名时间，以及时间线分组顺序与时钟显示。
- `journal-preview.json`：用演示夹具的 22 个瞬间检查新的轻量时间线：宽屏 6 列 / 1080×700 为 5 列等大方块、日期标题文案、缩略图损坏数为 0 与无横向溢出；输出可复查截图。
- `calendar-jump.json`：验证日历打开/关闭（点击外部、Escape）、有内容日期与计数、年月面板、点击日期后滚动定位与高亮。
- `folder-switches.json`：验证顶部「日历旁边的文件夹」弹窗、逐文件夹开关后时间线计数/日历联动、全部关闭空状态、全部开启恢复、Escape/点外部关闭与侧栏快速筛选。
- `tray-lifecycle.json`：验证关闭窗口隐藏到托盘、进程与托盘仍存在、托盘单击恢复同一页面且不重新整理，以及在隐藏状态正常退出。
- `image-zoom.json`：普通照片的滚轮放大/缩小、百分比读数、50%–600% 边界、还原以及视频不缩放。
- `image-zoom-live.json`：实况动态播放期间滚轮不缩放、播完静态可缩放、重播重置并在播放期间再次禁用。
- `image-pan.json`：放大后逐次模拟 pointermove，验证图片平移与鼠标累计位移 1:1、抬起后停止及「还原」回到 100%。
- `account-switching.json`：验证只保留「账号管理」一个二级菜单项，同一页的账号列表、添加账号、解锁密码、Windows Hello 状态，以及密码设置/弱密码拒绝/错误密码拒绝/正确密码解锁/旧账号锁定与切回。
- `settings-menu-responsive.json`：1080×700 下验证账号管理弹窗完整可见、只显示一个菜单项、正文无横向或纵向溢出及 Escape 关闭返回相册。
- `account-logout.json`：验证每个账号行右侧的退出登录、退出锁定账号无需密码且不影响当前账号、退出当前账号后出现解锁另一个账号界面，以及错误/正确密码解锁剩余账号。
- `account-security-probe.json`：渲染器返回值不含 token/哈希/salt/密码；伪造 `helloVerified`、空/错/对象/空值密码、路径式账号 ID 与弱密码的负向探测。
- `account-media-isolation.json`：验证切换账号后旧账号的 fresh original/thumb 请求被主进程拒绝、重载后旧 URL 从内存缓存清除、切回解锁原账号后媒体恢复。
- `password-change.json`：修改已设置解锁密码时显示当前密码、新密码、确认三项；错误当前密码显示“当前解锁密码不正确”，正确当前密码修改成功。

注意：1.0.1 起 `CLOUDNEST_DEMO`、`CLOUDNEST_E2E_PLAN`、`CLOUDNEST_DEBUG_FILE`、`CLOUDNEST_USER_DATA` 只在未打包的开发构建（`app.isPackaged === false`）生效；打包版不再运行这些测试计划。`packaged-smoke.json` 仅用于未加打包门禁的历史构建或 QA 专用构建。

`launch-config-exec.cs` 只是 Windows 测试环境中用来在受限沙箱外启动 Electron 的小工具，不参与产品构建。

## 本机自动化结果（交付前）

- `vitest`：11 个测试文件，105 项通过（含 5 项图片缩放/1:1 拖动测试、4 项锁定密码测试、10 项多账号状态测试、2 项旧账号响应隔离测试、4 项日历辅助测试、4 项文件夹可见性开关测试、35 项安全测试、10 项 LIVP/实况测试、3 项拍摄时间测试）。
- `calendar-jump.json`：日历对话框打开时 2026-12 有 5 个有内容日期（4 个 1 张、21 日与 20 日各 3 张）、12 个月份选择；点击 2026-12-08 后弹层关闭、目标日高亮、相对滚动区顶部 10px（`scrollTop=673`）。临时 203 项/21 天夹具验证跨年跳到 2025-03-08 后只渲染 3 个日期组/23 张图、有「回到最新」按钮，点击后恢复 18 组/180 张与顶部滚动位置。
- `folder-switches.json`：3 个文件夹（11+8+3=22）；「文件夹」按钮紧邻「日历」，打开后显示 3 个文件夹、各自数量和 3 个开关。关闭「旧手机备份」立即变为 19 项（0 损坏），按钮「文件夹 2/3」、副标题「共 19 个瞬间 · 已开启 2/3 个文件夹」，弹窗保持打开；只保留「旅行与风景」为 8 项。全部关闭显示「所有文件夹都已关闭」、0 张图；点「全部开启」恢复 22 项。Escape 和点外部均关闭（`open:false`）；侧栏单击「旧手机备份」仍进入该文件夹的 3 项视图，再点「全部时光」恢复 22 项。
- `tray-lifecycle.json`：22 项/3 个文件夹扫描完成后关闭窗口：`windowVisible=false`、`windowDestroyed=false`、`trayExists=true`，页面 `visibilityState=hidden`；隐藏期间 `lastScanAt=1797868442916`、`scanStatus=done`、22 项不变。托盘单击恢复：`windowVisible=true`、`sameDocument=true`、同一 `timeOrigin`、22 张缩略图 0 损坏、无整理横幅、`lastScanAt` 仍不变；连续两轮后能在隐藏状态正常退出（退出码 0，0 个步骤错误）。
- 1.1.0 CloudNest 更名：`vitest` 84 项通过；用 `CLOUDNEST_*` 变量重跑 `journal-preview.json`（22 项、宽屏 6 列 / 1080×700 5 列、0 损坏、无横向溢出）、`tray-lifecycle.json`（22 条日志、0 错误、托盘唤醒同一文档、无重扫）和 `security-ui.json`（19 条日志、0 错误；`window.cloudnest` 可用，`window.require/process/module` 为 undefined，`cloudnest:` CSP）。
- 1.1.1 图片缩放走查：`zoom.test.ts` 4 项通过（全套 88 项/9 文件）；`image-zoom.json` 普通照片 100%→120%→246%→50%→还原 100%，`defaultPrevented=true`，22 张缩略图/读取正常；视频滚轮 `defaultPrevented=false`、无缩放样式或读数/提示；`image-zoom-live.json` 实况播放中滚轮不缩放且视频继续播放，播完静态可到 120%，重播后重置到 100%、播放中禁用，播完可缩到 84%，0 个步骤错误。
- 1.1.9 安全整改走查：`vitest` 11 文件 / 105 项通过（新增 scrypt 参数/旧密码验证/失败退避 3 项）；`password-change.json` 16 条日志 0 错误：修改密码要求「当前解锁密码」，错误旧密码被拒，正确旧密码修改成功；`account-security-probe.json` 9 条日志 0 错误、`account-switching.json` 45 条日志 0 错误继续通过。
- `capture-time.json`：四个文件的云盘 `createdAt/updatedAt` 都是 2026-11；时间线按 `takenAt` 排到 2025-02-03（IMG_8736.PNG，时钟 14:05）和 2024-06-15（IMG_8735.HEIC，时钟 09:30），无 `takenAt` 的文件分别按云盘时间 2024-11-03 与文件名 2023-12-31 回退；0 个损坏缩略图。
- `live-photo.json`（合成 JPEG+MOV 夹具）：1 个 `.livp` 被索引并在照片筛选内；缩略图 960px 正常；查看器动态 `readyState=4`、`paused=false`、`duration=5.055`、错误码为空；播完显示「重播实况」，点击后再次播放成功。
- 1.0.5 视图走查：`journal-preview.json` 得到 22 个等大缩略图、0 损坏、宽屏 6 列/1080×700 5 列、无横向溢出；`demo-flow.json` 47 步无错误事件，视频仍 `readyState=4`；`live-photo.json` 复测仍通过（角标为 `LIVE`，自动播放/播完回静态/重播均通过）。
- 真实格式验证（公开的 iPhone 15 HEIC + HEVC MOV 样例，仅本地临时测试，不随源码分发）：HEIC 解码为 480×640 缩略图与 1200×1600 预览图；HEVC 动态 `readyState=4`、`duration≈2.005`、`videoWidth=1440`、无错误；播完可回到静态并重播。
- `security-ui.json`：渲染进程无 `require/process/module`；CSP 拦截远程 fetch/图片；定位/摄像头/麦克风权限被拒绝；`window.open` 与远程/自定义协议导航被拦下。
- 1.1.4–1.1.8 账号走查（真实 Electron 演示数据）：`account-switching.json` 45 条日志 0 错误；`account-logout.json` 31 条日志 0 错误（锁定账号无需密码退出；退出当前账号进入解锁另一个账号界面，错密码拒绝、正确密码进入）；`account-security-probe.json` 9 条日志 0 错误（token/哈希/salt/密码不外泄，伪造 proof、空/错/对象/空值密码、路径式 ID 全部被拒）；`account-media-isolation.json` 11 条日志 0 错误（切换后 fresh original/thumb 被拒，重载清除旧 URL 内存缓存，切回解锁后恢复）；`vitest` 11 文件 / 105 项通过。
- Electron fuses 读取：`RunAsNode`、`NodeOptions`、`NodeCliInspect` 为 disabled；`CookieEncryption`、`EmbeddedAsarIntegrityValidation`、`OnlyLoadAppFromAsar` 为 enabled。
- 1.0.2 Windows 启动修复：安装包 `customInstall` 与便携版解压后的 `icacls` 只给应用目录补充两项 AppContainer `(OI)(CI)(RX)`；已在安装到测试目录后通过 `icacls` 确认。当前绿色目录 `CloudNest.exe` 可在不带 `--no-sandbox` 的普通方式下启动。
- `demo-flow.json`：47 条日志，无 console error / step error / 渲染进程异常；22 张缩略图全部加载，视频 `readyState=4`，切换递归后 13 项，页面标题/计数/分组符合预期。
- `demo-responsive.json`：重启后 13 项索引与文件夹计数恢复；1080×700 下 `scrollWidth=1080` 无横向溢出；查看器图片已加载。
- 1.0.0 的 `packaged-smoke.json`：在打包后的 `win-unpacked/CloudNest.exe` 上完成「选择手机相册 → 11 个瞬间，缩略图 0 损坏 → 打开原图已载入」；便携版在可写的 `TEMP/TMP` 下同样通过。
- 1.0.1 起测试/演示钩子只对开发构建开放；最终打包版 `win-unpacked/CloudNest.exe` 与便携版均已启动到真实扫码登录页；ASAR 仅 17 个条目、无 `node_modules`。
- 自动化环境对 Electron 使用了测试专用 `--no-sandbox`（否则 CI 沙箱阻止 Chromium 子进程）；最终启动命令不含该参数。

完整截图与原始 JSONL 日志属于测试产物，未提交到源码包。
