# DEV // HUB — 个人数字工作台

极简深色极客风（Linear / Vercel 质感）个人导航与趣味小站，纯静态前端零构建步骤，开箱即用，原生适配 Cloudflare Pages + Pages Functions。

## 包含模块

- **首页工作台 (`/`)**：Bento 卡片布局，支持上海时间**时段自适应（早报模式 ↔ 深夜电台模式）**，聚合 IT-Tools、今日一碟、今日一影、3 分钟极客早报、今日一技/每日一问/每日找茬交互卡、NBA 今日焦点、Hana // Muse 最新周更联动、本地暂存便签、常用直达链接与**本机数据 JSON 一键导出/导入备份**；支持快捷键 `1`–`8` 秒切与 **`Cmd/Ctrl + K` 全局命令面板**。
- **站内工具箱 (`/tools/`)**：内置同源静态版 **IT-Tools** (`/apps/it-tools/`)，顶部导航栏与主站保持完全一致，支持宽屏模式，无需跳出当前域名。
- **极客早报 (`/digest/`)**：3 分钟信息降噪台，优先读取 Muse 每日精选定刊 `data/digest.json`（点击条目滑出站内摘要抽屉阅读，含 TL;DR、核心要点与 Muse 点评），同时支持切换实时流模式（聚合 HN、GitHub、V2EX、DEV.to）与本地已读进度条。
- **今日一碟 (`/vinyl/`)**：每天上海时间 `00:00` 自动切换一张经典摇滚专辑，带黑胶旋转动效、iTunes 30 秒原声试听、**整张专辑 30s 巡礼连播 & 空格播放/暂停**、**Apple Music 国区直连**、**`?album=<id>` 直链分享**、**音乐血统与影响脉络（受谁影响 / 影响了谁，支持馆藏一键跳碟）**、**盲听猜碟挑战**、**Web Audio 黑胶底噪 / 深夜雨声 + 番茄钟**、**个人听歌打卡与评分**、全部曲库唱片架以及 **PNG 日签海报导出**。
- **今日一影 (`/film/`)**：每天零点切换一部影史佳作，包含高清电影海报（支持 `data/films.json` 预置 `posterUrl` 与 `functions/api/film-poster.js` 自动补抓降级）、**5 色电影色盘（点击复制 HEX）**、**色盘猜片挑战**、经典台词、短评、豆瓣/IMDb/Letterboxd 直达、**`?film=<id>` 直链分享**、**已看/未看筛选**、**PNG 日签海报导出**与个人观影打卡评分。
- **今日一听 (`/podcast/`)**：不内置播放器、专注单集语义检索的中文播客「听觉维基」。覆盖 `忽左忽右`、`鼓腹而游`、`历史学人`、`边角聊`、`怪东西Weird History`、`山有虎`、`电影巨辩`、`日知录`、`时雨集`、`东亚观察局`、`非马非牛` 11 档播客（均配齐小宇宙链接与 Apple Podcasts 国区兜底），支持上位概念/实体检索（如搜 `南北朝` 或 `北周` 跨节目召回）、**可折叠历史朝代轴与锚点跳转**、**可折叠嘉宾索引与常驻嘉宾筛选（≥2 期）**与本机想听/已听/随记。首页统计读取轻量 `data/podcast-meta.json`。
- **今日一技 / 每日一问 / 安全找茬 (`/qotd/`)**：精选 Linux / 网络 / Git 命令速记、分布式/安全核心概念、系统设计思考题与 **Spot the Bug 安全代码找茬交互模式**，支持分类筛选、关键词搜索与本地收藏/攻破进度记录。
- **NBA 看板 (`/nba/`)**：按上海时间（`Asia/Shanghai`）精准归类的昨/今/明三日赛程、智能自动刷新、主队置顶、防剧透模式、**主队开赛 & 末节决胜时刻桌面通知**、**站内完整 Box Score 抽屉（含纯 SVG 胜率走势图与 Clutch 关键回合）**（`functions/api/nba-summary.js`）以及 **东西部实时战绩榜**（`functions/api/nba-standings.js`）。
- **Hana 空间 (`/hana/`)**：为 Muse 预留的独立创作与实验自留地，可自由接管与发挥。

## 本地预览

无需安装任何依赖，在项目目录下启动任意静态服务器即可：

```bash
python3 -m http.server 8788
```

然后浏览器打开 `http://localhost:8788`（本地静态模式下没有 Cloudflare Pages Functions，NBA 接口与支持 CORS 的早报数据源会自动降级直连）。

## 自定义配置

1. **替换自建 IT-Tools 链接**：编辑 `config.js` 中的 `tools.itTools.url`。
2. **扩充曲库 / 片库 / 题库**：分别编辑 `data/albums.json`（可选配 `influencedBy` / `influenced` 音乐血统字段，格式为 `{ name, note, albumId? }`）、`data/films.json` 与 `data/daily-bits.json`，按相同格式追加即可。
3. **接入 Muse 每日早报 (`data/digest.json`)**：
   - Muse 每天定时抓取与提炼后，覆写 `data/digest.json` 并推送即可，`/digest/` 与首页预览会自动优先加载：
   - 顶层字段：`date`、`edition`、`editor`、`updatedAt`、`editorNote`、`items[]`。
   - 单条字段：`id`、`source`（`hn` | `github` | `v2ex` | `devto`）、`title`（原标题）、`zhTitle`（中文标题）、`url`（原文链接）、`discussUrl`（可选讨论链接）、`meta`、`tags[]`、`tldr`（一句话结论）、`bullets[]`（核心要点数组）、`museTake`（Muse 点评）。
4. **接管 `/hana/`**：直接编辑 `hana/index.html` 或将独立子应用放入 `hana/` 目录。
5. **一听（`/podcast/`）播客扩库与 Muse 自动同步**：
   - 节目源与受控分类词表位于 `data/podcast-sources.json`，线上索引位于 `data/podcast-index.json`。
   - 增量抓取、分批打标合并、校验与新增节目均通过 `scripts/podcast-sync.mjs` 完成，详细操作流见 [docs/MUSE_PODCAST_SYNC.md](docs/MUSE_PODCAST_SYNC.md)。

## 部署到 Cloudflare Pages

1. 将本目录推送到你的 GitHub 仓库。
2. 登录 Cloudflare Dashboard → **Workers & Pages** → **Create** → **Pages** → 关联该仓库。
3. **Build command** 留空，**Build output directory** 填 `.`（根目录），点击部署。
   - `functions/api/nba.js`、`nba-summary.js`、`nba-standings.js`、`digest.js` 与 `film-poster.js` 会自动作为 Cloudflare Pages Functions 生效。
4. 部署完成后进入项目的 **Custom domains**，添加你的域名并按提示配置 `CNAME` 记录即可。
