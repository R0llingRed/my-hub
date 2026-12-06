# Muse 一听（`/podcast/`）播客主题索引库 · 扩库与自动同步 SOP

本文档供 **Muse**（自动化定时任务 / Agent）以及维护者使用，用于给 **一听（`/podcast/`）** 播客主题索引库做**日常增量追更**、**历史老单集批量回填（Backfill）**和**新增播客源**。

---

## 为什么这套方案能稳定抓取全部 11 档节目？

小宇宙托管的大量泛用型 RSS（`feed.xyzfm.space`）对机房/代理 IP 启用了严格的 ACL（直接请求会 `302 -> 403`）。因此同步脚本 [scripts/podcast-sync.mjs](../scripts/podcast-sync.mjs) 采用**双源策略**：

1. **主源：Apple Podcasts Lookup API**（`itunes.apple.com/lookup?id=<appleId>&entity=podcastEpisode&limit=200&country=cn`）
   - 零鉴权、全球 CDN 稳定可用，包含全部 11 档节目的最新单集（至多 200 期）与完整 Show Notes。
   - 脚本会自动按 `releaseDate` 倒序排列后再截断（避开部分节目如《山有虎》默认按时间正序返回的坑）。
2. **补充源：开放 RSS（`preferRss: true`）**
   - 对非 `xyzfm.space` 托管、直接开放标准 XML 的节目（如《非马非牛》的 `fmfn.online/feed/audio.xml`、`山有虎`、`电影巨辩`），支持突破 Apple 200 期上限拉取更早的历史归档，并自动与 Apple 数据按 `guid` / 归一化标题去重合并。

所有数据、词表与待处理队列分别位于：
- 节目清单与受控分类词表：[data/podcast-sources.json](../data/podcast-sources.json)
- 线上索引库：[data/podcast-index.json](../data/podcast-index.json)
- 暂存待打标队列（已加入 `.gitignore`）：`data/podcast-pending.json`

---

## 一、日常增量同步流程（建议每日或每周 2 次由 Muse 执行）

### 第 1 步：拉取最新单集并去重
```bash
node scripts/podcast-sync.mjs fetch --limit-per-show 5
```
- 脚本会比对 `data/podcast-index.json` 中已有的 `guid` 和归一化标题。
- 如果输出显示 `当前 pending 队列共 0 期`，说明没有新单集更新，**直接结束本次任务（0 token 消耗）**。

### 第 2 步：取出待打标批次
```bash
node scripts/podcast-sync.mjs batch --size 15
```
- 输出包含 `taxonomy`（受控 `domains` 与 `eras` 词表）和待处理单集的 `rawNotes`。

### 第 3 步：Muse 语义打标并合并回索引库
Muse 将打标结果写成临时 JSON 数组文件（例如 `data/podcast-batch-tmp.json`，已被 `.gitignore` 忽略），然后执行合并与校验：
```bash
node scripts/podcast-sync.mjs merge data/podcast-batch-tmp.json
rm -f data/podcast-batch-tmp.json
node scripts/podcast-sync.mjs validate
```
- `merge` 会自动从 `data/podcast-pending.json` 回填 `guid`、`show`、`date`、`duration`、`host`、`appleUrl`、`showXyzUrl` 等不可变元数据，校验字段合法性并按日期倒序写回 `data/podcast-index.json`，同时自动清理已消费的 pending 条目。

### 第 4 步：提交推送上线
```bash
git add data/podcast-index.json
git commit -m "podcast: Muse sync (+N episodes)"
git push
```
Cloudflare Pages 会在数十秒内自动完成构建部署。

---

## 二、历史老库批量回填（Backfill，断点续传）

如果想把某档长青节目（比如《忽左忽右》《非马非牛》《历史学人》）的历史老单集也一批批洗进索引库：

1. **按节目分步拉取进 pending 队列**：
   ```bash
   # 例如先拉取《忽左忽右》最近 50 期（也可传 --all 拉取最多 200~500 期）
   node scripts/podcast-sync.mjs fetch --show hzhy --limit-per-show 50
   ```
2. **分批打标与合并（天然断点续传）**：
   - 每次运行 `node scripts/podcast-sync.mjs batch --size 15` 取出 15 期；
   - Muse 打标后执行 `merge`；
   - `data/podcast-pending.json` 会自动扣除已完成条目，哪怕中途中断，下次继续 `batch` 即可，不会重复消耗 token。

> **规模提示**：当 `data/podcast-index.json` 扩展到 3,000 期以上时，前端已内置分页加载（每次 24 条）；若未来突破 5,000 期，可将详尽的 `highlights` 拆分为按 `showId` 懒加载或迁移至 Cloudflare D1。

---

## 三、新增播客节目

1. 在本地或由 Muse 查询节目 Apple ID 与开放 RSS：
   ```bash
   node scripts/podcast-sync.mjs add-show "节目名称"
   ```
2. 将输出的 JSON 片段补充 `id`、`accent`、`tagline`、`xiaoyuzhouUrl` 后，追加进 [data/podcast-sources.json](../data/podcast-sources.json) 的 `shows` 数组。
3. 立即拉取该节目最近单集并走一遍 `batch -> merge -> validate`：
   ```bash
   node scripts/podcast-sync.mjs fetch --show <新节目id> --limit-per-show 10
   ```

---

## 五、Podcast Index 回填导入（pre-200 老存量）

Apple Lookup 单档上限最近 200 期，xyzfm RSS 又是 IP 白名单制，200 期之前的
老存量只能走 Podcast Index。2026-12-06 Nick 拍板试用，Hana 用自己的 Muse
邮箱（hry777@muse.ai）注册了免费只读 API key，凭据只存在工作目录上一级的
`../.podcastindex.env`（0600），绝不打印、不入 git、不入聊天。

```bash
node scripts/podcastindex-import.mjs --dry-run   # 先演练，看净新增数
node scripts/podcastindex-import.mjs --apply     # 确认后写入 pending 队列
node scripts/podcastindex-import.mjs --dry-run --show hzhy  # 只看一档
```

- 脚本对 8 档 xyzfm 节目各发 1 次 `episodes/byfeedid` 请求（不爬全库，遵守 PI ToS），
  feed id 见脚本内 `FEEDS`：hzhy 887080、dygcj 1064748、bjl 5865314、lsxr 6417525、
  rzl 5647718、gfey 1064284、gdx 7620321、syj 7775333。
- 去重三层：PI 批次内按归一化标题去重（PI 原始条目含重复/重发，例如忽左忽右
  846 条原始仅 663 个唯一标题）、已入库、已有 pending；与 `fetch` 相同的
  guid + 归一化标题双重比对。
- 写入后队列排序与 `fetch` 一致：忽左忽右严格优先，组内日期倒序；新期仍走
  Apple 追新（PI 收录滞后约 2–3 周）。
- 2026-12-07 已执行 `--apply`：PI 原始 1,842 条，净新增 1,425 期，pending 队列
  226 → 1,651 期（忽左忽右 621 期，最老到 2018-01-28）。此后重复执行是幂等的，
  只会补漏，不会重复入队；按周三、周六每轮约 60 期的节奏消化。

## 六、给 Muse 的任务 Prompt 模板

可将下面这段指令直接放入 Muse 的定时任务说明中：

> 检查本仓库播客索引同步：
> 1. 执行 `node scripts/podcast-sync.mjs fetch --limit-per-show 5`。
> 2. 若 `pending` 为 0，无需修改仓库，直接结束。
> 3. 若有新增单集，循环执行 `node scripts/podcast-sync.mjs batch --size 12` 读取 `taxonomy` 与 `rawNotes`，为每期生成严格符合结构的 JSON：
>    - `domains` 严格从 `taxonomy.domains` 选 1–2 个；`era` 严格从 `taxonomy.eras` 选 1 个（非历史/时代无关填 `null`）。
>    - `tags` 写 5–9 个标签，**必须显式补全上位概念词**（例如聊到「西魏/北周」必补「南北朝」「魏晋南北朝」；聊到「宣德/弘治」必补「明朝」「明清」；聊到特定导演必补「电影」「影评」）。
>    - `entities` 提取核心历史人物、政权、制度、地名、作品或概念；`guests` 提取节目明确提到的嘉宾姓名；`books` 提取提及书名。
>    - `summary` 写 1–2 句凝练导语，`highlights` 写 2–3 条基于 `rawNotes` 的具体脉络，严禁编造 Show Notes 未提及的内容。
> 4. 保存到 `data/podcast-batch-tmp.json` 后执行 `node scripts/podcast-sync.mjs merge data/podcast-batch-tmp.json && rm -f data/podcast-batch-tmp.json && node scripts/podcast-sync.mjs validate`。
> 5. 校验 0 错误后提交 `data/podcast-index.json`（commit message 如 `podcast: Muse sync (+N episodes)`）并 push 到 `main`。
