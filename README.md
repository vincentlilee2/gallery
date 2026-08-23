# 📸 Gallery — 本地相册浏览系统

> 本地目录驱动的 Google Photos 风格相册：绑定你的照片目录，目录树浏览、CLIP 语义搜索、拖拽移动、真实改盘。
> 完全本地运行，照片不上传任何服务器。

## 功能特性

- **目录树浏览**：按 年份/国家/地点 层级导航，缩略图网格滚动加载
- **🔮 CLIP 语义搜索**：本地 AI 模型（ViT-B-32），按**内容**搜照片——搜「雪山 滑雪」返回滑雪照，搜「dog」找到所有狗的照片（不是按文件名）
  - 中文自动翻译为英文（内置 179 词映射表），英文直通最准
  - 首次建索引 5-8 分钟，之后秒级查询
- **拖拽移动**：图片/视频拖到左侧目录树即真实移动文件（视频自动生成小幽灵图）
- **右侧预览面板**：点击放大（HEIC/HEIF/NEF 自动转 JPEG），上一张/下一张
- **文件操作**：新建目录 / 移动 / 复制 / 删除（应用内确认弹层），全部真实改盘
- **日期范围过滤**：自动匹配当前目录年份

## 系统要求（请先阅读）

| 系统 | 支持 | 说明 |
|---|---|---|
| **macOS** | ✅ 完整支持 | HEIC/HEIF/RAW 缩略图走系统 `sips`（实测最可靠） |
| **Linux** | ✅ 支持（常见格式） | JPG/PNG/WebP 等缩略图走 sharp（npm 预编译）；HEIC 尝试解码（部分 iPhone HEIC 可能失败）；RAW 不支持 |
| **Windows** | ✅ 支持（常见格式） | 同 Linux：JPG/PNG/WebP 等缩略图正常，HEIC 尽力，RAW 不支持 |

> 缩略图引擎：**sharp**（跨平台 npm 库，自动带平台二进制）+ **sips**（仅 macOS 处理 HEIC/RAW）+ **ffmpeg**（视频封面）。视频封面优先用 ffmpeg-static 自带二进制，否则用系统 PATH 的 ffmpeg（需自行安装：`brew install ffmpeg` / Windows 官网安装包）。

其他依赖：

- **Node.js ≥ 18**（前端 Vite 5 要求；推荐 20+）
- **Python 3.10+**（仅 CLIP 语义搜索需要，可选）

## 快速开始

```bash
git clone https://github.com/vincentlilee2/gallery.git
cd gallery
npm install
npm run dev
```

启动后：

- 前端：http://localhost:18920
- 后端：http://localhost:18910 （`/api/health` 可验证）

默认绑定 `~/Pictures/vincent`（不存在会自动创建空目录）。打开浏览器即可浏览。

## 绑定你自己的照片目录

通过环境变量配置（所有变量可选）：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `GALLERY_DIR` | `~/Pictures/vincent` | 照片根目录（绑定后所有操作真实作用于该目录；**CLIP 语义搜索服务也读取此变量**） |
| `GALLERY_PORT` | `18910` | 后端端口 |
| `CLIP_PORT` | `18912` | CLIP 语义搜索服务端口（见下） |

> 不设置 `GALLERY_DIR` 时默认绑定 `~/Pictures/vincent`（首次启动自动创建空目录）。目录不存在时会自动创建，无需手动 mkdir。

```bash
# macOS / Linux
GALLERY_DIR=/Volumes/Photo/2023 npm run dev
```

## CLIP 语义搜索（可选，推荐）

默认不启动也能用全部浏览/文件操作功能；要启用语义搜索：

```bash
# 1. 安装 Python 依赖（首次约 2-4 GB）
pip install torch open_clip_torch

# 2. 启动 CLIP 服务（独立进程，常驻 :18912）
python3 server/clip_search.py

# 3. 启动应用（另开终端）
npm run dev
```

- Apple Silicon Mac 自动使用 MPS 加速；其他平台自动回退 CPU
- 首次启动自动构建全库索引（`~/.gallery-clip-index.npz`，5-8 分钟），之后秒级加载
- 不启动 CLIP 服务时，搜索按钮会提示「语义搜索服务未启动」

## 技术栈

- 后端：Node.js + Express（流式文件 + HTTP Range 视频拖放）
- 前端：React + Vite
- 语义搜索：Python + OpenCLIP（ViT-B-32 / laion2b）
- 缩略图：**sharp**（跨平台 npm 库）+ **sips**（仅 macOS 处理 HEIC/RAW）+ **ffmpeg**（视频封面），缓存于 `~/.gallery-cache/`

## 常见问题

| 问题 | 解决 |
|---|---|
| 缩略图空白 / 404 | HEIC/RAW 在非 macOS 上可能无法解码（sharp/libheif 限制）；视频封面需 ffmpeg（`ffmpeg-static` 二进制未下载时请安装系统 ffmpeg） |
| 前端打开是空白页 | Node 版本 < 18 → 升级 Node |
| 端口被占用 | 设 `GALLERY_PORT=18911 npm run dev` |
| 视频无法拖动进度条 | 换 Safari（HEVC/MOV 支持最好），或确认后端 18910 正常 |
| 删错文件了？ | 删除有应用内确认弹层；建议先拖到「待移除」目录再核对 |

## 目录结构

```
gallery/
├─ server/
│  ├─ index.js          # Express 后端（浏览/文件操作/缩略图/搜索代理）
│  ├─ clip_search.py    # CLIP 语义搜索服务（独立进程）
│  └─ clip_translate.py # 中文→英文翻译表（179 词）
├─ src/                 # React 前端
├─ vite.config.js       # 前端端口 + /api 代理
└─ package.json
```

## 许可证

MIT — 自由使用、修改、分发。
