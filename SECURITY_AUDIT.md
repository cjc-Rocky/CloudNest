# 云巢（CloudNest）1.1.9 安全审计记录

审计日期：2026-12-21（初版）；2026-12-25（1.1.8 账号安全复测）；2027-01-01（1.1.9 第三方审查复核与整改）  
审计范围：`src/` 全部主进程、预加载、渲染器与共享代码，Electron/Chromium 启动配置，打包配置，生产依赖与本机测试产物。  
审计方式：威胁建模 + 人工逐文件代码审查 + `npm audit` + 单元测试 + 真实 Electron 窗口内的自动化安全探针。没有进行独立第三方渗透测试。

## 结论摘要

- 没有发现可被普通远程攻击者直接利用的高危或严重漏洞。
- 发现并修复了 **1 类中等风险（远程 URL 处理可被利用做 SSRF 的路径）**、**1 类中等风险（Electron 窗口导航/权限配置过宽）**、**1 类中等风险（测试钩子在打包版仍可被环境变量启用）**，以及若干低风险的纵深防御问题（见下）。
- 这些修复已进入 **1.0.1** 至 **1.1.9** 的源码与发布包；1.1.0 为云巢品牌版本，1.1.1 增加滚轮缩放，1.1.2 修正拖动 1:1，1.1.3–1.1.7 增加设置、多账号与账号锁/解锁密码/Windows Hello/逐账号退出，1.1.8 修复账号与切换的并发隔离、媒体缓存与旧会话重放问题；1.1.9 整改第三方审查发现的本地临时文件、密码修改/退避、scrypt 参数校验与 HEIC 解码前限额问题。
- 依赖审计口径更正（1.1.9）：本项目所有运行时 JavaScript/WASM 库都在 `devDependencies` 并由打包器打入成品，`npm audit --omit=dev` 无法覆盖它们，不能据此宣称“运行时 0 漏洞”。请使用 `npm audit` 完整审计；当前完整审计报告 8 条告警（1 high、7 moderate），全部位于只在构建时使用的 `electron-builder` 工具链中，不随应用分发、不在运行时执行；详见第 5 节及第 9 节。
- **1.1.8 账号复测发现并修复了 3 类高危并发隔离缺陷**（旧账号在途令牌刷新、旧账号在途云盘响应、已取消扫码添加的迟到轮询影响新账号）、账号切换窗口旧相册/媒体访问与 Chromium HTTP 缓存复用问题，并增加旧版 `session.bin` 防重放标记；见第 8 节。
- 自动化验证：**105 项单元测试**全部通过（11 个文件）；桌面端自动走查与账号/切换安全负向探针通过；渲染器隔离/权限/CSP 探针全部符合预期。

## 0. 1.0.2 修订说明（可靠性修复）

1.0.2 不改变上文的渲染器隔离、URL 策略或 IPC 边界，修复的是启动兼容性：Electron 43+ 的 `install_dir_access.cc` 会检查 Windows AppContainer 沙箱子进程能否读取安装树。如果目录继承了 AppContainer 包 SID 却缺少 `ALL APPLICATION PACKAGES` 的读取执行项，应用会在创建窗口前以 `STATUS_BREAKPOINT (0x80000003 / -2147483645)` 退出。

- 安装包：`build/installer.nsh` 的 `customInstall` 在文件复制完成后，只对 `$INSTDIR` 补充 `S-1-15-2-1:(OI)(CI)(RX)` 与 `S-1-15-2-2:(OI)(CI)(RX)`，随后才继续创建快捷方式和首次启动；`electron-builder.yml` 的 `nsis.include` 显式包含该脚本。
- 便携版：`scripts/patch-electron-builder-portable.mjs` 在打包前给 bundled `portable.nsi` 注入同一条 `icacls`（只作用于本次解压的临时目录），再由 `npm run dist` 调用。
- 这是一次**最小权限的只读+执行 ACL 修复**：不授予写权限，不设置 `--no-sandbox`，不改变 fuses；应用仍以 `sandbox: true` 运行。
- 本机验证：1.0.2 安装包静默安装到测试目录后，`icacls` 实际显示目录与 `CloudNest.exe` 都带两项 AppContainer `(I)(RX)`；在绿色目录（由 `release/win-unpacked` 复制并应用同样的 ACL 修复）普通启动到真实扫码登录页，未带 `--no-sandbox`。
- 受限测试环境的限制：本工具的 Windows 账户/沙箱令牌无法将 NSIS 安装写入默认用户资料目录，也无法让桌面服务在 D 盘根目录写入便携版临时文件，因此没有在本机自动化环境里完成“点安装包→默认目录→自动启动”和“便携版双击”的完整交互验证。安装包的 ACL 步骤已通过测试目录静默安装实测；便携版的注入脚本已由 electron-builder 的打包期调试输出确认编译进最终 `portable.nsi`，逻辑与安装包相同。

## 0.1 1.0.3/1.0.4 新增面：iOS `.livp` 实况照片与拍摄时间

1.0.3 新增了对云端 `.livp` 的扫描、按需解析、缩略图、静态图查看和动态播放。新增攻击面与处理：

- `.livp` 是用户云盘中的不可信 ZIP。`src/main/live-photo.ts` 只在内存解压，不把 ZIP 成员名/路径当文件系统路径使用，也不落盘成员原名；只接受扩展名为 jpg/jpeg/heic/heif/png 或 mov/mp4 的普通成员，忽略 `__MACOSX` 与 `._*`，只允许 stored/deflate，拒绝加密/其他压缩方式。
- 解压前限制：原文件 ≤320MB、成员 ≤256 个、单成员与解压总量上限（静态图 ≤80MB、视频 ≤300MB、总计 ≤360MB）；解压后再核对实际长度。名称/内容不一致时按 magic bytes 嗅探静态图格式，无法识别的 still 整个包按无效处理。
- HEIC 静态图交给 libheif-js（通过 heic-decode）解码；解码前有输入大小限制，解码后校验边长 ≤24000、总像素 ≤1 亿且 RGBA 缓冲长度一致；随后仅输出最大 1600px 的长边 JPEG 预览和 640px 缩略图，不把原始 RGBA 发给渲染器。JPEG/PNG 静态图原样作为预览（属于用户自己的文件）。
- 动态视频通过 `cloudnest://live-video/<id>` 提供，只读取该账号缓存目录中由解析器写出的 `video.bin`，不接收渲染器提供的路径；支持单段 Range，请求范围会做边界校验；原文件下载仍保存完整原始 `.livp`，改动云盘内容的能力不存在。
- 实况解析缓存位于 `data/<账号哈希>/live/<文件ID哈希>/`，退出登录会随该账号索引删除；不写云盘。单次同时只做一个重解析任务（`MAX_LIVE_BUILD_JOBS=1`），格子里大量实况照片不会同时触发几百个 HEIC 解码/下载。
- 新引入 fflate（MIT）、heic-decode（ISC）、libheif-js（LGPL-3.0）和 jpeg-js（BSD-3-Clause），许可证原文已加入 `licenses/`，记录在 `THIRD_PARTY_NOTICES.md`。这些库由 esbuild 打进主进程 bundle，不向渲染器暴露 Node 能力。
- 仍继承前述残余风险：源数据来自云盘，非法 HEIC 的底层解码器健壮性最终依赖 libheif；只支持 ZIP 结构的 LIVP 与静态图 + MOV/MP4 这一形态；HEIC 预览为转码 JPEG，不是无损原图。

1.0.4 还开始读取文件列表中的 `mediaMetaInfo.takenAt` 作为拍摄时间。该字段来自云盘服务端、属于不可信输入：只接受长度 ≤64 的字符串；解析为本地时间戳时必须是有限数值，且年份在 1900–2100 之间；缺失/无效时分别回退到文件名日期、云盘 `createdAt/updatedAt`。它只影响本地分组和显示，不参与任何网络请求或文件路径；索引读取时同样按长度重新约束并随现有 library.json 持久化。

### 0.2 1.0.9 托盘驻留的边界

- 系统托盘 `Tray`、托盘菜单和关闭拦截全部只在主进程；没有新增渲染器 IPC、网络请求或文件写入面。托盘图标来自打包内的固定 `build/icon.ico`，菜单只有固定文案「打开云巢」与「退出云巢」。
- `close` 事件仅在非退出流程中被 `preventDefault()` 并 `hide()`；托盘菜单「退出云巢」、`app.quit()` 或系统退出会经过 `before-quit` 设置退出标志，允许窗口真正关闭并销毁托盘。
- 隐藏到托盘期间程序仍保留已授权的登录会话、索引与缓存，直到用户从托盘退出或 Windows 会话结束；这与普通最小化一样属于本机可信进程的内存状态。

### 0.3 1.1.0 品牌更名（CloudNest）的边界

- 中文可见名改为「云巢」，英文产品名、可执行文件（`CloudNest.exe`）、交付目录、`appId`（`com.cloudnest.gallery`）、`package.json` 名称、接口类型（`CloudNestApi`）、桥接对象（`window.cloudnest`）、自定义协议（`cloudnest://`）和开发测试变量（`CLOUDNEST_*`）统一为英文。
- 更名没有新增渲染器 IPC、放宽 CSP 或改变 URL/文件校验；`cloudnest:` 与更名前的媒体协议规则一一对应，旧协议名不再注册。安全探针已在改名后的真实 Electron 窗口重跑通过。
- 打包版默认用户数据目录变为 `%APPDATA%\CloudNest`，与旧版 `%APPDATA%\合映` 分离；旧目录不被新版本读写。1.0.9 的可运行备份与源码快照仅用于回滚，不再修改。

### 0.4 1.1.1 图片查看器滚轮缩放

- 缩放只是渲染器的展示状态（`scale/x/y`），不新增 IPC、网络请求、文件访问或权限。`wheel` 监听只挂在图片查看器的 stage，并使用 `passive: false` 仅阻止该区域的默认滚动；视频 stage 不绑定该监听。
- 缩放被限制在 0.5–6 倍、平移按视口边界限制；数值来自本机 DOM 的 `WheelEvent`/指针事件，不参与任何云盘 URL、路径或 IPC 参数。实况照片动态播放期间不挂监听且会重置为 100%，只有静态画面可缩放；点击重播时再次重置并禁用。
## 1. 威胁模型

云巢是一个本地 Windows 桌面程序，主要资产与信任边界：

1. **云盘登录会话（Authorization）**：等价于云盘访问权，30 天有效并可续期。不能出现在渲染器、日志、URL 或错误提示中。
2. **云盘返回的元数据**：文件名、文件夹名、缩略图 URL、下载直链等。它们由远端服务返回，**不能当作可信输入**。
3. **渲染器页面**：用 Chromium 显示内容。需要假设它可能被意外注入脚本（纵深防御），因此必须隔离 Node、阻止任意联网/导航/权限，并限制 IPC 能做的事情。
4. **本机文件系统**：保存/外部打开时写文件。文件名来自云端，必须防止路径穿越、保留设备名、非法字符和扩展名注入。
5. **构建/发布链**：最终用户运行的是打包、合并后的 JS；源码中的测试/演示入口不应带入生产。

不在范围内：已取得当前 Windows 用户权限的本地恶意软件、被攻陷的操作系统/内核、云盘服务器自身被攻陷、用户主动把授权凭据交给攻击者。

## 2. 已修复的问题

### 2.1 远程 URL 可指向任意 HTTP(S) 目标（SSRF 路径）

**位置**：`cloud/cloud-client.ts` 的 `safeUrl()`，`media-service.ts` 的缩略图、原文件、下载流程。

**原行为**：只检查 URL 是否以 `http(s)://` 开头。若云盘响应被篡改（或未来接口返回异常的 URL 字段），主进程会按该 URL 去请求任意 `http://` 地址、回环地址、内网地址或云元数据地址；`fetch`/`net.fetch` 还会自动跟随重定向，第一跳合法也可能跳到内网。服务端返回的缩略图只检查响应头，最大 30 MB 是在读完整响应体之后才检查。

**修复**（`src/main/security.ts` 与 `media-service.ts`）：

- 新增统一 URL 策略 `safeRemoteUrl`：**只允许 `https:`**；拒绝 URL 内嵌凭据、IPv6 字面量、单标签内网主机名、`localhost`、`.local`、`.internal`、`.corp`、`.home` 等后缀；拒绝回环、RFC1918 私网、链路本地（含 `169.254.169.254`）、CGNAT、组播/保留地址等 IPv4 字面量。
- 停止自动跟随重定向：缩略图、下载和原文件读取都改为**手动重定向**，每一跳都重新过 `safeRemoteUrl`/`safeRedirectTarget`，最多 3 跳；任一跳不合法即中止。
- 缩略图仅在响应 `Content-Type` 属于安全图片类型白名单时缓存/返回，附带 `X-Content-Type-Options: nosniff`；在读取响应体前检查 `Content-Length`，读取后再次检查大小。
- 合法远程下载直链和缩略图在返回/缓存前都必须通过此策略；`getDownloadUrl` 若只返回不安全地址，则报错而不是继续请求。
- 个人云 API 主机仍限定为 HTTPS 的 `*.yun.139.com` / `yun.139.com`；主 API 请求增加 16 MB 响应体上限。

**测试**：`tests/security.test.ts` 覆盖 20+ 种协议/回环/私网/IPv6/内网/重定向降级情况；`tests/cloud-client.test.ts` 覆盖恶意下载直链与恶意缩略图被丢弃。

### 2.2 Electron 渲染器安全配置过宽

**位置**：`src/main/index.ts`、`src/renderer/index.html`、`media-service.ts` 的 `registerSchemesAsPrivileged`。

**原行为**：

- `will-navigate` 只拦截非 `file://`，任意本地 `file://` 页面都能替换主界面；
- `setWindowOpenHandler` 会对任何 `https://` 地址调用 `shell.openExternal`（无 UI 入口需要它）；
- 没有显式拒绝权限请求；
- `devTools: true` 在正式打包版也生效；
- CSP 没有 `object-src` / `frame-src` / `worker-src` / `base-uri` / `form-action` 限制；
- 自定义 `cloudnest:` 协议注册了不需要的 `bypassCSP` 与 `corsEnabled`。

**修复**：

- 导航白名单收紧为**精确等于**主界面 `renderer/index.html` 的 `file://` URL；同时拦截 `will-navigate`、`will-redirect`、`will-attach-webview`；`window.open` 一律拒绝。
- 主窗口显式设置 `webSecurity: true`、`allowRunningInsecureContent: false`、`webviewTag: false`、`navigateOnDragDrop: false`；保留 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；正式版 `devTools: false`。
- 对默认 session 设置：`setPermissionRequestHandler(... => callback(false))`、`setPermissionCheckHandler(() => false)`，拒绝摄像头、麦克风、地理位置、通知、剪贴板读等所有浏览器权限。
- CSP 改为 `default-src 'none'` 起步，并限制 `object-src/frame-src/worker-src/base-uri/form-action` 为 `'none'`；只允许本地脚本/样式/字体与 `cloudnest:` 媒体资源，`connect-src 'self'`。
- 自定义协议只保留 `standard`、`secure`、`supportFetchAPI`、`stream` 四项必要权限。
- `web-contents-created` 全局阻止 `will-attach-webview`。

**验证**：真实 Electron 窗口内探针 `tests/plans/security-ui.json` 结果：`window.require/process/module` 均为 `undefined`；远程 `fetch` 与远程图片被 CSP 阻止；地理定位 `denied`、摄像头/麦克风 `NotAllowedError`；`window.open` 被拒绝；尝试导航到 `https://example.com` 与 `cloudnest://original/...` 后页面仍停留在本地主界面。安全加固后完整 UI 流程仍通过：22 张缩略图正常加载、原图显示、视频自动播放。

### 2.3 打包版仍可用环境变量启用演示/测试钩子

**位置**：`src/main/index.ts` 顶部与 `runE2E` 调用。

**原行为**：`CLOUDNEST_DEMO`、`CLOUDNEST_E2E_PLAN`、`CLOUDNEST_DEBUG_FILE`、`CLOUDNEST_USER_DATA` 在打包版也会被读取；`CLOUDNEST_E2E_PLAN` 可以在主窗口内执行任意渲染器 JS（虽然渲染器本身无 Node，但仍不应在正式产品里保留该入口）。

**修复**：这些开关只由 `!app.isPackaged` 的开发构建读取；打包版忽略它们，`devTools` 在打包版关闭。`CLOUDNEST_E2E_PLAN` 的计划文件读取与执行路径在打包版不可达。调试日志同样只在开发构建启用。

**验证**：最终打包版用真实扫码登录页启动验证；开发构建继续运行测试走查。

### 2.4 外部打开临时文件的扩展名与保存文件名未充分净化

**位置**：`media-service.ts` 的 `runOpenExternally` / 原 `sanitizeFilename`。

**修复**：

- 新增 `safeTempExtension()`：临时文件只允许 1–8 位小写字母数字扩展名，否则统一 `.bin`；临时文件基名是文件 ID 的 SHA-1 前缀，不含用户提供的路径片段。
- 保存对话框默认名净化：去掉路径分隔符、控制字符、DEL/C1 与双向排版覆盖字符；清除结尾点/空格；Windows 保留设备名（`CON`、`NUL`、`COM1`、`LPT9` 等）前加下划线；限制长度并保留扩展名。
- 该默认名只用于保存对话框；最终保存位置仍完全由用户在系统对话框里选择。

**测试**：`tests/security.test.ts` 中覆盖了 `../../`、Windows 反斜杠、`file.jpg:stream`、控制字符/双向覆盖字符、保留设备名、超长名与异常扩展名。

### 2.5 其它加固

- **授权续期 XML**：对拼入 XML 的凭据部分做 XML 转义；授权凭据解析限制 65,536 字符。IPC 层的 token 输入、文件夹 ID、媒体 ID 也加上长度/类型上限。
- **IPC 输入约束**：渲染器传入的 `parentId`、`id`、文件夹草稿等只接受预期类型；扫描项目上限 250,000；文件夹选源仍最多 24 个。
- **减少随包发布的代码**：React、lucide-react、qrcode、字体等已由 Vite/esbuild 打包进最终 JS；它们从 `dependencies` 移到 `devDependencies`，不再把无用的 `node_modules` 放进安装包的 `app.asar`，从而缩小运行时攻击面（开发依赖中的构建工具漏洞也就不会被打包进去）。
- **Electron fuses**（`electron-builder.yml`）：打包后禁用 `RunAsNode`、`NODE_OPTIONS`、`--inspect` 参数；启用 Cookie 加密、Embedded ASAR Integrity Validation 与 `OnlyLoadAppFromAsar`。这能防止攻击者通过环境变量或替换 app 目录加载未受校验的代码；以最终 `win-unpacked/CloudNest.exe` 的 fuses 读取结果为准。

## 3. 原有防护中仍然保留的部分

- 浏览器渲染器 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；preload 只暴露一个很小的 `window.cloudnest` API 面，不暴露 `ipcRenderer`。
- 授权 token 只存在主进程内存与 Windows DPAPI 加密的 `secure/session.bin` 中；`AuthStatus` 只向渲染器暴露脱敏账号、到期时间与容量；日志不含 token、账号明文、原始 URL。
- 登录失败/服务异常时错误信息只包含简短中文说明；不会把原始 HTTP 响应、预签名 URL 或堆栈发回渲染器。
- `cloudnest://` 自定义协议只接受当前相册里的文件 ID，再用 SHA-1 生成缓存文件名并查表；不接收路径、URL 或查询参数作为文件位置。
- 本地索引 `library.json` 读入时会重新校验来源与收藏；缩略图缓存按账号哈希分目录；退出登录删除索引/缩略图缓存并清除授权。
- 不自动跟随外部跳转，不运行更新器，不执行下载文件（「系统应用打开」只由用户显式点击 `shell.openPath` 触发）。
- `window.open`、远程页面导航、摄像头/麦克风/定位、远程 fetch/图片加载在安全探针中全部被阻止。

## 4. 验证证据（1.0.1–1.1.9）

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test`（Vitest，worker threads） | **11 个测试文件 / 105 项通过** |
| `npm audit --omit=dev` | **0 个已知漏洞** |
| `tests/plans/demo-flow.json`（加固后） | 47 条步骤日志、0 个 error 事件；22 个瞬间全部缩略图加载；原图载入；视频 `readyState=4` 并播放；递归关闭后 22→13 |
| `tests/plans/security-ui.json` | 隔离、CSP、权限、弹窗、远程导航、自定义协议导航测试全部符合预期 |
| `tests/plans/login.json` | 真实云盘登录公钥/二维码生成、等待扫码轮询（未登录真实账号） |
| Electron fuses 读取 | 见打包输出记录（`RunAsNode` 等已禁用） |
| 打包版启动 | `win-unpacked/CloudNest.exe` 启动到真实扫码登录页（无测试钩子） |

测试环境说明：本机自动化环境禁止 Chromium 在未关闭 OS 级沙箱的情况下创建子进程，因此自动走查的命令行使用了测试专用的 `--no-sandbox` 参数。**这只是测试命令行的环境限制**：应用代码与最终启动命令不包含该参数，产品仍按 `BrowserWindow` 的 `sandbox: true` 与 Chromium 默认沙箱运行。

真实账号的完整登录与读取没有在自动化中完成（需要用户本人扫码确认）；扫码二维码生成与等待状态已联机验证。

## 5. 依赖审计（更新至 1.1.9）

### 审计口径更正（1.1.9）

`package.json` 没有 `dependencies`；Electron、React、fflate、heic-decode、jpeg-js 等运行时组件全部列为 `devDependencies`，最终由打包器打进 `dist/main.cjs` / `dist/renderer`，`app.asar` 中不带 `node_modules`。因此 `npm audit --omit=dev` 不检查这些被实际交付的组件，不能用于证明运行时 0 漏洞。`package.json` 的脚本已改为 `npm run audit` → `npm audit`（全量审计）；运行时组件仍需随完整审计结果和 Electron 安全公告跟踪升级。

### 完整审计（含构建工具）

当前 `npm audit` 报告 **8 项（1 high、7 moderate）**，全部来自只在构建时运行的 `electron-builder` 依赖树：`tar`（high）以及 `@electron/universal`、`app-builder-lib`、`dmg-builder`、`electron-builder`、`electron-builder-squirrel-windows`、`minimatch`、`semver`（moderate）。这些包不出现在最终 `app.asar` 或应用运行时，不随产品分发。构建时请只在可信源码目录执行 `npm install && npm run dist`，并关注上游修复后升级构建工具。

## 6. 仍存在的风险与建议

1. **未签名二进制**：1.0.2–1.1.9 仍是未签名构建。旧 1.0.2 文件已重命名为 `Legacy-Heying-1.0.2-*` 并更新 `release/SHA256SUMS.txt`，内容未改。新构建未签名；SmartScreen 可能提示未知发布者。
2. **非官方接口**：扫码登录与个人云文件接口依赖中国移动云盘现有实现，可能被服务端改版破坏。不要把应用用于唯一备份；重要数据请保留官方 App/网页端的原始备份。
3. **云盘侧信任**：URL 策略阻止私网/回环/链路本地字面量与不安全重定向，但不会对云盘官方返回的域名做 DNS pinning；如果官方 API 或 TLS 本身被攻陷，本应用无法阻止。
4. **无独立第三方审计**：本次是开发方自查与自动测试，不构成安全认证。若用于高风险环境，建议另请独立安全团队复核最终二进制和账号流程。
5. **构建工具告警**：仅影响构建机，不随产品分发；不要在不信任的目录中运行构建。
6. **未验证真实账号全流程**：需要用户本人用手机 App 扫码；如果真实账号遇到登录或读取失败，请先停止输入凭据并保留错误信息，不要把它发送给不可信的第三方。

## 7. 报告问题

如发现安全问题，请优先在私下渠道联系作者/维护者，不要在公开 issue 中贴出授权凭据、二维码、原文件或个人云目录内容。报告中请附版本号（`1.1.9`）、Windows 版本、复现步骤和已脱敏的错误信息。

## 8. 1.1.8 账号、切换与加密安全复测（2026-12-25）

本次按用户要求重点复核账号、切换账号、解锁密码、Windows Hello、二维码添加和退出清理，同时重跑 Electron 渲染器隔离与依赖审计。方式：源码逐文件复核 + 并发/参数攻击回归 + 真实 Electron 演示窗口探针。未进行独立第三方渗透测试。

### 8.1 已确认并修复的问题

1. **【高危】旧账号的在途令牌刷新可写入新账号**（`src/main/cloud/auth-manager.ts`）：原 `ensureFresh()` 在 await 前捕获旧账号 A 的授权信息；若 A→B 切换期间刷新返回，原实现会把 A 的新 authorization 赋给当前 B 的 `this.credential` 并持久化，之后实际以 A 身份访问云盘；刷新失败还会 `invalidate()` 清空新账号账号库。**修复**：增加认证代次 `sessionEpoch`，任何活动账号/会话身份变更（登录、添加、切换、退出、失效）都递增；`refresh()` 在 await 返回后及每次状态写入/失败失效前校验代次与原始授权，代次过期抛 `STALE_ACCOUNT`，绝不写新账号、也绝不失效新账号。新增回归测试验证旧刷新成功/失败两种分支。
2. **【高危】CloudClient 的旧账号在途请求会驱动新账号重试/失效**（`src/main/cloud/cloud-client.ts`）：原 `request()` 在 await fetch 后对新 active 调 `ensureFresh(true)`、重试原 A 的 URL/payload、或 `invalidate()` 清库。**修复**：请求开始固定 `requestEpoch`，每次 await（ensureFresh、fetch、response.text、重试）后校验；旧代次成功响应丢弃、认证失败响应不再刷新/重试，失效改用 `invalidateIfCurrent(epoch)`。新增 2 项回归测试。
3. **【高危】已取消/切换/退出后的二维码轮询结果可重新激活添加账号流程**（`src/main/index.ts`）：原 `pollQrSession()` 在 await `session.poll()` 后不检查会话是否仍是当前对象，取消/切换/退出清空 pending 后，迟到的 done 结果仍可能重新写入 `pendingAddedCredential`。**修复**：增加 `qrGeneration`，`disposeQr()` 递增；`startQrSession()` 两个 await 后均校验 generation，过期结果自行 dispose；`pollQrSession()` 在 poll 返回后校验 `qrSession === session && qrPurpose === purpose`，add 模式还校验认证代次未变；过期轮询返回 cancelled/none，不能复活 pending。
4. **【中危】切换窗口期间 Library/媒体仍返回旧账号 A 数据**（`src/main/library-manager.ts`、`index.ts`）：认证 activeId 先变 B 而 Library 尚未换的 await 窗口中，`library.getState` 和 `cloudnest://` 媒体仍可读 A。**修复**：`LibraryManager.getSnapshot()/getItem()` 强制校验 `accountHash === auth.getAccountHash()`，不一致返回空快照/无此文件；`activateCurrentAccount()` 先同步启动 `loadForAccount()` 使旧快照立即失效，再等待缓存清理后才发 auth/accounts 事件；`finishLogin`/`bootSession` 的 quota/refresh 也绑定认证代次，旧代次异步回调不再改新账号配额或触发扫描。
5. **【中危/纵深】本地媒体被 Chromium HTTP 缓存跨账号复用**（`src/main/media-service.ts`、`index.ts`）：原 thumbnails 响应 `public, max-age=31536000, immutable`，原图/预览/实况 `private, max-age=3600`，云端返回的 original 响应头原样透传；切换/退出后缓存仍可返回旧图。**修复**：所有媒体成功/失败响应统一 `Cache-Control: no-store`（包括把远端 original 响应包一层移除 ETag/Last-Modified/Expires），并在账号切换/添加、逐账号退出、全部退出、首次登录和启动时调用 `session.defaultSession.clearCache()`。**残余**：同一渲染器文档内 Blink 的内存图片缓存仍可能在页面重载前用已加载的旧 URL 返回旧图（`session.clearCache()` 清不掉该进程内内存缓存；实测重载后旧 URL 立即失败）。正常账号切换会重建 GalleryScreen、不再引用旧 URL；能持续运行脚本并预先取得旧 URL 的已受控渲染器属于更高危前提。该项列为低风险残余而非完全消除。
6. **【中/条件】已初始化账号库被删除/损坏后，遗留的旧版 `session.bin` 可被迁移逻辑无锁复活**：**修复**：增加 `secure/vault-initialized` 标记；`persist()` 成功写 vault 后写标记，正常加载已有 vault 也写标记；旧单账号 `session.bin` 迁移仅在“无标记 + 无可用 vault + session 存在”时执行一次。正常路径退出/清空不会再被旧 session 重新迁移；已有旧用户首次升级仍能正常迁移一次。**残余**：磁盘满/权限错误下 `persist()` 仍可能吞掉写入失败（见 8.4）。

### 8.2 未发现绕过的攻击面（负向测试）

- 普通 IPC 参数无法伪造 Hello 结果：`accounts.switchTo(id, {helloVerified:true})` → “解锁密码格式不正确”；`null`/空密码/错密码 → 拒绝；`accounts.switchWithHello()` 不接收渲染器 proof，只由主进程调用 Windows PowerShell WinRT `UserConsentVerifier`；仅系统返回 `Completed` 且可用性 `Available` 才继续。未发现命令注入（固定 EncodedCommand + 环境变量传参 + execFile 无 shell）。
- 弱/空解锁密码被拒；路径式/超长账号 ID 的 `switchTo`/`logoutAccount` 不匹配任何账号，无法越界清理目录。
- `AuthStatus` 与 `AccountsState` 的渲染器返回字段仅含脱敏账号/状态/配额等；探测确认不包含 authorization、`demo-session`、密码明文、scrypt、salt 或 hash 字段；`getAuthorization` 不在 `window.cloudnest.auth`/`accounts` API 上；`contextIsolation:true`、`nodeIntegration:false`、`sandbox:true`、`webSecurity:true`、`devTools:false`（打包版）等隔离探针仍通过。没有找到直接伪造普通 IPC 参数解锁现有 locked 账号的路径。
- `security-ui.json` 19 条日志 0 错误；CSP 仍阻止远程 fetch/图片，权限仍被拒，window.open/远程导航/自定义协议导航仍被拦。
- Windows Hello/密码哈希：scrypt 随机盐 + `timingSafeEqual`；明文密码不落盘；DPAPI 账号库 ACL 仅当前 Windows 用户/SYSTEM/Administrators。生产依赖 `npm audit --omit=dev` 0；完整 npm audit 8 项全在构建期 dev 依赖且不在 asar。

### 8.3 回归验证结果

- `vitest`：**11 个测试文件 / 102 项通过**（新增 3 项：旧账号刷新成功/失败不污染新账号、CloudClient 旧账号响应不重试/不清库；原有账号/密码/安全测试全部通过）。
- `account-media-isolation.json`：基线原图可加载；切换后 fresh original/thumb 请求均失败；重载后旧 URL 失败；切回解锁原账号后图片恢复（0 错误）。
- `account-security-probe.json`：9 条日志 0 错误；参数/secret/弱密码/非法 ID 负向检查全部符合预期。
- `account-switching.json` 45 条日志 0 错误；`account-logout.json` 31 条日志 0 错误；`security-ui.json` 19 条日志 0 错误。

### 8.4 仍存在的风险与建议（本次确认）

1. **账号锁是应用内门禁，不是磁盘加密**：`data/<hash>/library.json`、缩略图和实况缓存仍是明文；同一 Windows 用户权限的其它进程可读取这些缓存，亦可调用 DPAPI 解密账号库（DPAPI 绑定 Windows 用户，不是应用专属密钥）。若目标是防御本机同用户恶意软件，需要额外做全盘/每账号加密与进程隔离，不能只依赖当前账号锁。
2. **无在线解锁限速、密码最低 6 个字符**：`scryptSync(N=16384,r=8,p=1)` 单次约数十毫秒，主进程同步派生会短暂阻塞；渲染器可持续尝试猜测，6 位数字密码空间较小。建议提高最小长度/强度提示、增加失败退避或限速，并避免在锁定页泄露猜测结果。当前测试未发现哈希比较绕过。
3. **修改已解锁账号的密码不要求旧密码**：处于活动状态时能执行渲染器脚本的代码可调用 `accounts.setPassword` 改掉锁密码，随后用户旧密码失效；它不能直接解锁其它 locked 账号，但建议“修改密码”要求验证旧密码。
4. **账号 id 为手机号的无盐 SHA-256 前 24 位 hex**：渲染器同时拿得到 `138****1234` 与 `id`，枚举 10,000 个中间四位即可反推出完整号码；token 未泄露。建议新账号使用随机 UUID/HMAC 标识，且迁移已有数据目录。
5. **持久化/删除错误仍可能 fail-open**：`persist()` 和若干清理函数吞掉磁盘错误；磁盘满、文件被占用或异常退出时，活动退出可能报告成功而旧 vault/session 仍在。建议让持久化返回结果、失败时拒绝报告退出成功，清理 `.tmp`，并在不可写时 fail-closed。该风险需要本地磁盘/权限条件，非普通路径可直接触发。
6. **退出后不清理的外置临时文件**：用户主动“保存到本地”的文件、`%TEMP%/cloudnest-open` 下为外部打开生成的明文临时文件，未随账号退出清理；这是残留面和潜在跨账号复用风险。建议按账号记录临时文件并在退出时清理，保存到用户目录的文件只能由用户自行管理。
7. **高度权限的本地渲染器脚本前提**：当前 CSP/隔离/导航已通过探针，但如果未来出现 XSS 或放宽隔离，账号 API 缺少 senderFrame 白名单，任何本地脚本都能调用 setPassword/logout/switch 等（不能解密凭据，但可改密/退出/重载）。建议 IPC 校验 senderFrame URL/origin、将账号操作限定到设置窗口来源。
8. 未签名二进制、非官方云盘接口/云盘侧信任、无独立第三方审计等原有风险仍适用（见第 6 节）。

## 9. 1.1.9 第三方审查复核与整改（2027-01-01）

其他 AI 对公开的 1.1.8 源码做了一次只读审查。我逐条对照源码确认：没有新的远程高危漏洞；报告多数事实成立，但部分属于设计取舍或低风险加固。1.1.9 处理了其中我认为需要修复的项目：

| 复核项 | 核实 | 1.1.9 处理 |
| --- | --- | --- |
| 重启后活动账号自动恢复、不要求再次解锁 | 部分属实：只有 active 账号会恢复，其他 locked 账号保持锁定 | 保留持久登录设计；文档明确说明 |
| 退出 locked 账号不需要验证会删凭据/缓存 | 属实，且有二次确认 | 保留，这是用户明确要求的行为 |
| 外部打开临时文件固定路径、可预置、复用、不清理 | 基本属实 | 已修复：`mkdtemp` 每次新建随机目录，文件名固定 `media.<安全扩展名>`，始终重新下载；切换/退出/退出应用清理本次目录，启动清理旧版 `%TEMP%/cloudnest-open` |
| DNS rebinding / 仅字面量 URL 校验 | 属实，但 HTTPS 证书让实际利用很难 | 未在 1.1.9 实施 DNS pin（属低风险纵深防御，后续可做） |
| API 主机允许任意 `*.yun.139.com` 并接收令牌 | 属实 | 未收紧（担心遗漏官方区域主机导致真实登录/浏览失败；需要官方主机清单后再做白名单） |
| 无失败限速、改密不验旧密码、最少 6 字符 | 属实 | 已修复限速和改密验证：连续失败 5 次后从 15 秒起指数退避，最长 5 分钟；修改已有密码必须输入当前密码；最少长度仍为 6，建议用户设置更长密码 |
| `verifyLockPassword` 信任记录里的 scrypt N/r/p | 属实但风险很低：需先能写 DPAPI 账号库 | 已修复：只接受 N=16384、r=8、p=1、16 字节盐、64 字节哈希 |
| `npm audit --omit=dev` 审计口径是空的 | 成立 | 已把脚本 `audit:runtime` 改为 `audit` 执行完整 `npm audit`，文档更正“运行时 0 漏洞”的表述；完整审计当前 8 项均来自仅构建期的 electron-builder 工具链，不随成品分发 |
| HEIC/LIVP 解码在 Electron 主进程，畸形文件可能拖垮主进程 | 属实，属稳健性/可用性风险 | 已减少内存峰值：先用 `decodeHeic.all()` 读取声明尺寸，宽高/1 亿像素上限在分配 RGBA 缓冲区之前检查；未迁移到独立 worker/utilityProcess，主进程解码造成阻塞的风险仍属残余 |
| CSP `style-src 'unsafe-inline'`、`appGetInfo` 返回 `dataPath` | 属实，低风险 | `appGetInfo` 已移除 `dataPath`；`unsafe-inline` 仍因 React 内联样式需要保留 |

仍保留的 1.1.8 残余风险：账号锁不是磁盘加密、DPAPI 同用户可解密、密码最少 6 字符（已有限速）、内存缓存/临时文件在特定同用户攻击前提下、磁盘写失败时 `persist()` 可能 fail-open、Windows Hello 的实际生物识别提示仍需用户确认。1.1.9 未改变 `本机交付目录` 以外的旧版目录，也没有放宽任何既有安全边界。

1.1.9 验证：`vitest` **11 个测试文件 / 105 项全部通过**（新增 3 项：旧密码验证、尝试退避、scrypt 参数校验）；真实 Electron 演示模式 `password-change.json` 16 条日志 0 错误（修改密码三项输入、错误当前密码被拒、正确当前密码修改成功），`account-security-probe.json` 9 条日志 0 错误，`account-switching.json` 45 条日志 0 错误。
