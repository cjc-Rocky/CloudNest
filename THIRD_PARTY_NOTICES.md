# 第三方组件与参考项目说明

云巢（CloudNest）以 AGPL-3.0-only 发布。以下列出随应用分发或用于开发、测试的主要第三方组件；完整许可证原文见 `licenses/` 目录或各依赖包内的 LICENSE 文件。

## 随应用运行的主要组件

| 组件 | 版本 | 许可证 | 用途 |
| --- | --- | --- | --- |
| Electron | 45.8.2 | MIT | 桌面运行时（Chromium / Node） |
| React / React DOM | 19.3.x | MIT | 渲染器界面 |
| lucide-react | 1.94.x | ISC | 界面图标 |
| qrcode | 1.5.x | MIT | 将登录二维码内容编码为 PNG Data URL |
| fflate | 0.8.4 | MIT | 读取 .livp（ZIP）内的照片与动态视频，带解压大小上限 |
| heic-decode | 2.1.0 | ISC | 将 iOS 实况照片里的 HEIC 静态图解码为 RGBA 像素 |
| libheif-js | 1.23.7 | LGPL-3.0 | heic-decode 使用的 libheif WebAssembly 解码器（随主进程 bundle 分发） |
| jpeg-js | 0.4.4 | BSD-3-Clause | 把缩放后的 HEIC 画面编码成浏览器可显示的 JPEG 缩略图/预览图 |
| Manrope（@fontsource-variable/manrope 分发） | 5.3.x | SIL OFL 1.1 | 界面中的拉丁数字与字重字体 |
| Noto Serif SC | 可变字体，来自 Noto CJK | SIL OFL 1.1 | 中文标题与正文的衬线显示字体 |

Manrope 的许可证文本见 `licenses/OFL-Manrope.txt`；Noto Serif SC 的许可证文本见 `licenses/OFL-NotoSerifSC.txt`。字体文件通过应用本身的资源目录分发，未改动其许可证含义。

新增的实况照片组件许可证文本见 `licenses/LICENSE-fflate.txt`、`licenses/LICENSE-heic-decode.txt`、`licenses/LICENSE-libheif-js-LGPL-3.0.txt`、`licenses/LICENSE-jpeg-js.txt`。`heic-decode` 上游仓库没有单独提供 LICENSE 文件，`licenses/LICENSE-heic-decode.txt` 依据其 `package.json` 的 `ISC` 声明与作者信息整理了标准 ISC 文本；对应源码与许可证信息见 https://github.com/catdad-experiments/heic-decode 和 https://github.com/catdad-experiments/libheif-js 。这些库只随主进程 bundle（`dist/main.cjs`）分发，不会重新以独立 `node_modules` 形式随安装包发布。

## 构建、测试用主要组件（不随运行时界面分发）

| 组件 | 版本 | 许可证 |
| --- | --- | --- |
| electron-builder | 26.18.x | MIT |
| Vite / @vitejs/plugin-react | 8.4.x / 6.3.x | MIT |
| TypeScript | 7.1.x | Apache-2.0 |
| esbuild | 0.28.x | MIT |
| Vitest | 5.1.x | MIT |
| @types/node、@types/react 等类型声明 | 对应版本 | MIT |

## 协议参考项目

- **OpenList**（https://github.com/OpenListTeam/OpenList）及其 `drivers/139` 驱动，AGPL-3.0。云巢的个人云域名发现、文件列表字段、MCloud 请求签名、令牌续期思路与缩略图字段解析参考了该项目。
- **GIYN-S/dsh-mcloud**（https://github.com/GIYN-S/dsh-mcloud），AGPL-3.0。云巢的二维码登录流程、登录状态码解释以及个人云新文件接口参考了该项目。
- **jark006/JarkViewer**（https://github.com/jark006/JarkViewer），GPL-3.0。云巢的 iOS 实况照片（`.livp` ZIP 包）识别与成员选择规则参考了其 `ImageDatabase::unzipLivp / loadLivp` 的公开实现；云巢用 TypeScript、fflate 与 libheif-js 独立实现了有大小上限的解压、HEIC 转码和查看器内播放，没有把 JarkViewer 的 C++ 二进制或界面复制进产品。

这些项目与云巢没有隶属关系；云巢没有直接复制它们的界面或资源文件。协议细节可能随中国移动云盘服务端更新而变化，云巢也不对第三方服务作任何可用性承诺。

## 测试与文档素材（不进入安装包）

- `tests/fixtures/demo-assets/photo-*.jpg`：来自 [Lorem Picsum](https://picsum.photos/) 的示例摄影图片，用作自动化测试和文档截图的演示媒体；其原始来源为 Unsplash 图片。仅用于本项目测试/展示，不随安装包或便携版分发。
- `tests/fixtures/demo-assets/video-demo.mp4`：来自 [MDN Web Docs 的 CC0 示例视频 flower.mp4](https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4)，CC0。
- `tests/fixtures/demo-assets/live-demo.livp`：仅由本项目已有的演示图片 `photo-01.jpg` 与 `video-demo.mp4` 组成的合成 .livp 夹具，用来验证实况照片的 ZIP 解析、缩略图与自动播放流程。
- 界面中的装饰性插画、应用图标与品牌图形由本项目自行绘制。

## 参考链接

- 中国移动云盘开放平台：https://open.yun.139.com/ （用于确认官方开放平台面向企业开发者的授权边界）
- OpenList 139 驱动说明：https://doc.oplist.org/guide/drivers/139
- AGPL-3.0：https://www.gnu.org/licenses/agpl-3.0.html

云巢不是中国移动云盘官方客户端，也不代表中国移动、中国移动云盘或 OpenList 项目。
