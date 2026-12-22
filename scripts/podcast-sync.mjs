#!/usr/bin/env node
/**
 * 播客索引库 Muse 扩库与自动同步 CLI 工具（零外部依赖）
 *
 * 子命令：
 *   node scripts/podcast-sync.mjs fetch [--limit-per-show 10] [--show hzhy] [--all]
 *   node scripts/podcast-sync.mjs batch [--size 10] [--json-only]
 *   node scripts/podcast-sync.mjs merge <batch-file.json | ->
 *   node scripts/podcast-sync.mjs add-show "<节目名>"
 *   node scripts/podcast-sync.mjs validate
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const SOURCES_PATH = path.join(ROOT_DIR, 'data/podcast-sources.json');
const INDEX_PATH = path.join(ROOT_DIR, 'data/podcast-index.json');
const META_PATH = path.join(ROOT_DIR, 'data/podcast-meta.json');
const PENDING_PATH = path.join(ROOT_DIR, 'data/podcast-pending.json');

// ==================== 基础工具 ====================
function readJson(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

export function buildPodcastMeta(indexData) {
  const shows = indexData.shows || [];
  const episodes = indexData.episodes || [];
  const counts = {};
  const uniqueGuests = new Set();

  for (const s of shows) counts[s.id] = 0;
  for (const ep of episodes) {
    if (ep.showId && counts[ep.showId] !== undefined) {
      counts[ep.showId] += 1;
    }
    for (const g of ep.guests || []) {
      if (g) uniqueGuests.add(g);
    }
  }

  return {
    updatedAt: indexData.meta?.updatedAt || getTodayShanghai(),
    showCount: shows.length,
    episodeCount: episodes.length,
    guestCount: uniqueGuests.size,
    shows: shows.map((s) => ({
      id: s.id,
      name: s.name,
      count: counts[s.id] || 0,
    })),
  };
}

function getTodayShanghai() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function cleanText(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function normalizeTitleKey(showId, title) {
  const stripped = String(title || '')
    .trim()
    .replace(/^(?:Vol\.?|EP\.?|E|#)\s*\d+[\s｜|·.、:：-]*/i, '')
    .replace(/^第?\s*\d+\s*期[\s｜|·.、:：-]*/i, '')
    .replace(/^\d{1,4}(?=[\s｜|·.、:：\-《【])[\s｜|·.、:：-]*/, '')
    .replace(/[\s「」『』《》【】（）()\-—–_:：,，.。!！?？·｜|"'“”‘’]/g, '')
    .toLowerCase();
  return `${showId}::${stripped}`;
}

function extractEpisodeNumber(title) {
  const t = String(title || '').trim();
  const patterns = [
    /^(?:Vol\.?|EP\.?|#)\s*(\d+)/i,
    /^第?\s*(\d+)\s*期/,
    /^(\d{1,4})(?=[\s｜|·.、:：\-《【])/,
    /(?:Vol\.?|EP\.?)\s*(\d+)/i,
  ];
  for (const re of patterns) {
    const m = t.match(re);
    if (m) return m[1];
  }
  return '单集';
}

function formatDurationMs(ms) {
  const num = Number(ms);
  if (!num || Number.isNaN(num)) return '';
  return `${Math.max(1, Math.round(num / 60000))}m`;
}

function formatDurationStr(rawDuration) {
  const raw = String(rawDuration || '').trim();
  if (!raw) return '';
  if (/^\d+$/.test(raw)) {
    return `${Math.max(1, Math.round(Number(raw) / 60))}m`;
  }
  const parts = raw.split(':').map(Number);
  if (parts.length === 3 && parts.every((n) => !Number.isNaN(n))) {
    return `${parts[0] * 60 + parts[1]}m`;
  }
  if (parts.length === 2 && parts.every((n) => !Number.isNaN(n))) {
    return `${Math.max(1, Math.round(parts[0] + parts[1] / 60))}m`;
  }
  return raw;
}

function formatDateIso(rawDate) {
  if (!rawDate) return '';
  const d = new Date(rawDate);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function makeEpisodeId(showId, epLabel, guidOrTitle) {
  if (epLabel && /^\d+$/.test(epLabel)) {
    return `${showId}-${epLabel}`;
  }
  const hash = crypto
    .createHash('sha1')
    .update(`${showId}:${guidOrTitle}`)
    .digest('hex')
    .slice(0, 8);
  return `${showId}-${hash}`;
}

export function buildSearchQuery(showName, epLabel, title) {
  const cleanTitle = String(title || '')
    .replace(/^(?:Vol\.?|EP\.?|#)\s*\d+[\s｜|·.、:：-]*/i, '')
    .replace(/^第?\s*\d+\s*期[\s｜|·.、:：-]*/i, '')
    .replace(/^\d{1,4}(?=[\s｜|·.、:：\-《【])[\s｜|·.、:：-]*/, '')
    .trim();
  const shortTitle = cleanTitle.split(/[：:｜|？?—\-]/)[0].trim().slice(0, 18);
  return /^\d+$/.test(epLabel)
    ? `${showName} ${epLabel} ${shortTitle}`.trim()
    : `${showName} ${shortTitle}`.trim();
}

// ==================== 数据抓取（Apple Lookup + 开放 RSS） ====================
async function fetchJson(url, timeoutMs = 12000) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      'User-Agent': 'DevHubPodcastSync/1.0',
      Accept: 'application/json',
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

async function fetchAppleEpisodes(show) {
  if (!show.appleId) return [];
  const url = `https://itunes.apple.com/lookup?id=${encodeURIComponent(show.appleId)}&media=podcast&entity=podcastEpisode&limit=200&country=cn`;
  const data = await fetchJson(url);
  const rawEps = (data.results || []).filter((r) => r.wrapperType === 'podcastEpisode');

  return rawEps
    .map((r) => {
      const title = cleanText(r.trackName);
      const date = formatDateIso(r.releaseDate);
      const ep = extractEpisodeNumber(title);
      const guid = String(r.episodeGuid || r.trackId || `${show.id}:${title}`);
      const notes = cleanText(r.description || r.shortDescription || '').slice(0, 1200);
      return {
        guid,
        showId: show.id,
        show: show.name,
        ep,
        title,
        date,
        duration: formatDurationMs(r.trackTimeMillis),
        host: show.host,
        appleUrl: r.trackViewUrl || '',
        showXyzUrl: show.xiaoyuzhouUrl || '',
        searchQuery: buildSearchQuery(show.name, ep, title),
        rawNotes: notes,
        sourceType: 'apple-lookup',
      };
    })
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
}

function extractXmlTag(block, tagName) {
  const re = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = block.match(re);
  return m ? m[1] : '';
}

async function fetchOpenRssEpisodes(show) {
  if (!show.rssUrl) return [];
  const res = await fetch(show.rssUrl, {
    signal: AbortSignal.timeout(12000),
    headers: {
      'User-Agent': 'DevHubPodcastSync/1.0',
      Accept: 'application/rss+xml, application/xml, text/xml',
    },
  });
  if (!res.ok) throw new Error(`RSS HTTP ${res.status}`);
  const xml = await res.text();
  const blocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];

  return blocks
    .map((block) => {
      const title = cleanText(extractXmlTag(block, 'title'));
      const date = formatDateIso(cleanText(extractXmlTag(block, 'pubDate')));
      const ep = extractEpisodeNumber(title);
      const guid = cleanText(extractXmlTag(block, 'guid')) || `${show.id}:${title}`;
      const rawDesc =
        extractXmlTag(block, 'description') ||
        extractXmlTag(block, 'itunes:summary') ||
        extractXmlTag(block, 'content:encoded');
      const notes = cleanText(rawDesc).slice(0, 1200);
      const duration = formatDurationStr(cleanText(extractXmlTag(block, 'itunes:duration')));
      return {
        guid,
        showId: show.id,
        show: show.name,
        ep,
        title,
        date,
        duration,
        host: show.host,
        appleUrl: '',
        showXyzUrl: show.xiaoyuzhouUrl || '',
        searchQuery: buildSearchQuery(show.name, ep, title),
        rawNotes: notes,
        sourceType: 'rss',
      };
    })
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
}

async function fetchShowEpisodes(show) {
  const appleEps = await fetchAppleEpisodes(show);
  if (!show.preferRss || !show.rssUrl) {
    return appleEps;
  }

  let rssEps = [];
  try {
    rssEps = await fetchOpenRssEpisodes(show);
  } catch (err) {
    console.warn(`  [warn] ${show.name} RSS 补充失败 (${err.message})，回退至 Apple 数据`);
    return appleEps;
  }

  const appleByGuid = new Map(appleEps.map((e) => [e.guid, e]));
  const appleByTitle = new Map(appleEps.map((e) => [normalizeTitleKey(show.id, e.title), e]));

  const merged = [];
  const seenKeys = new Set();

  for (const r of rssEps) {
    const tKey = normalizeTitleKey(show.id, r.title);
    const matchedApple = appleByGuid.get(r.guid) || appleByTitle.get(tKey);
    const combined = matchedApple
      ? {
          ...r,
          appleUrl: matchedApple.appleUrl || r.appleUrl,
          duration: r.duration || matchedApple.duration,
          rawNotes: r.rawNotes.length >= matchedApple.rawNotes.length ? r.rawNotes : matchedApple.rawNotes,
        }
      : r;
    merged.push(combined);
    seenKeys.add(combined.guid);
    seenKeys.add(tKey);
  }

  for (const a of appleEps) {
    const tKey = normalizeTitleKey(show.id, a.title);
    if (!seenKeys.has(a.guid) && !seenKeys.has(tKey)) {
      merged.push(a);
    }
  }

  return merged.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
}

// ==================== CLI 子命令 ====================
function parseFlags(argv) {
  const opts = { limitPerShow: 10, show: '', all: false, size: 10, jsonOnly: false, positional: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--limit-per-show' && argv[i + 1]) opts.limitPerShow = Math.max(1, Number(argv[++i]) || 10);
    else if (a === '--show' && argv[i + 1]) opts.show = argv[++i];
    else if (a === '--all') opts.all = true;
    else if (a === '--size' && argv[i + 1]) opts.size = Math.max(1, Number(argv[++i]) || 10);
    else if (a === '--json-only') opts.jsonOnly = true;
    else opts.positional.push(a);
  }
  return opts;
}

async function cmdFetch(opts) {
  const sources = readJson(SOURCES_PATH);
  const indexData = readJson(INDEX_PATH, { episodes: [] });
  const existingPending = readJson(PENDING_PATH, []);

  const limit = opts.all ? 500 : opts.limitPerShow;
  const shows = opts.show
    ? (sources.shows || []).filter((s) => s.id === opts.show || s.name === opts.show)
    : sources.shows || [];

  if (shows.length === 0) {
    console.error(`未找到匹配节目: ${opts.show}`);
    process.exit(1);
  }

  const existingGuids = new Set();
  const existingTitleKeys = new Set();

  for (const ep of indexData.episodes || []) {
    if (ep.guid) existingGuids.add(String(ep.guid));
    existingTitleKeys.add(normalizeTitleKey(ep.showId, ep.title));
  }

  const pendingMap = new Map();
  for (const p of existingPending) {
    pendingMap.set(p.guid, p);
  }

  let totalAdded = 0;

  for (const show of shows) {
    try {
      const eps = await fetchShowEpisodes(show);
      const sliced = eps.slice(0, limit);
      let addedForShow = 0;
      let skippedForShow = 0;

      for (const ep of sliced) {
        const tKey = normalizeTitleKey(show.id, ep.title);
        if (existingGuids.has(ep.guid) || existingTitleKeys.has(tKey)) {
          skippedForShow += 1;
          continue;
        }
        if (!pendingMap.has(ep.guid)) {
          addedForShow += 1;
          totalAdded += 1;
        }
        pendingMap.set(ep.guid, ep);
      }

      console.log(
        `[${show.id}] ${show.name}: 拉取 ${sliced.length} 期 | 新增待打标 ${addedForShow} 期 | 已入库跳过 ${skippedForShow} 期`
      );
      await new Promise((r) => setTimeout(r, 180));
    } catch (err) {
      console.error(`[${show.id}] ${show.name} 拉取失败: ${err.message}`);
    }
  }

  // 队列排序：hzhy（忽左忽右）严格优先，其余节目在后；组内按日期倒序。
  // Nick 2026-12-06 拍板：回填以忽左忽右为先。
  const showRank = (ep) => (ep.showId === 'hzhy' ? 0 : 1);
  const nextPending = Array.from(pendingMap.values()).sort(
    (a, b) =>
      showRank(a) - showRank(b) ||
      (b.date || '').localeCompare(a.date || '')
  );

  if (nextPending.length > 0) {
    writeJson(PENDING_PATH, nextPending);
  } else if (fs.existsSync(PENDING_PATH)) {
    fs.unlinkSync(PENDING_PATH);
  }

  console.log(
    `\n完成: 本次新增待打标 ${totalAdded} 期，当前 pending 队列共 ${nextPending.length} 期。`
  );
}

function cmdBatch(opts) {
  const sources = readJson(SOURCES_PATH);
  const pending = readJson(PENDING_PATH, []);

  if (!Array.isArray(pending) || pending.length === 0) {
    console.log('当前没有待打标单集 (pending = 0)。');
    return;
  }

  const slice = pending.slice(0, opts.size);
  if (opts.jsonOnly) {
    console.log(JSON.stringify(slice, null, 2));
    return;
  }

  const promptPayload = {
    taxonomy: sources.taxonomy,
    remainingPending: pending.length,
    batchSize: slice.length,
    instructions: [
      '请为以下每期播客生成一条 JSON 对象，输出完整 JSON 数组以便执行 node scripts/podcast-sync.mjs merge <batch.json>：',
      '1. 保留 guid、showId、title；可选补充/修正 ep、guests[]、books[]；',
      '2. domains[] 必须严格从 taxonomy.domains 选取 1–2 个；era 必须为 null 或严格属于 taxonomy.eras；',
      '3. tags[] 写 5–9 个语义标签，务必补全上位概念词（如出现「西魏/北周」必须补上「南北朝」「魏晋南北朝」「制度史」）；',
      '4. entities[] 填关键历史人物、政权、地名、机构、导演/作品或核心概念；',
      '5. summary 写 1–2 句高密度导语；highlights[] 写 3 条具体要点（基于提供的 rawNotes，不可捏造未提及事实）。',
    ],
    items: slice,
  };

  console.log(JSON.stringify(promptPayload, null, 2));
}

function stripJsonFences(rawText) {
  const trimmed = String(rawText || '').trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

function cmdMerge(opts) {
  const target = opts.positional[0];
  if (!target) {
    console.error('用法: node scripts/podcast-sync.mjs merge <batch-file.json | ->');
    process.exit(1);
  }

  const rawText = target === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(path.resolve(ROOT_DIR, target), 'utf8');
  const parsed = JSON.parse(stripJsonFences(rawText));
  const items = Array.isArray(parsed) ? parsed : parsed.episodes || parsed.items;
  if (!Array.isArray(items) || items.length === 0) {
    console.error('merge 文件必须是非空 JSON 数组（或包含 episodes/items 数组）。');
    process.exit(1);
  }

  const sources = readJson(SOURCES_PATH);
  const indexData = readJson(INDEX_PATH, { meta: {}, episodes: [] });
  const pending = readJson(PENDING_PATH, []);

  const showMap = new Map((sources.shows || []).map((s) => [s.id, s]));
  const validDomains = new Set(sources.taxonomy?.domains || []);
  const validEras = new Set(sources.taxonomy?.eras || []);

  const pendingByGuid = new Map(pending.map((p) => [String(p.guid), p]));
  const pendingByTitle = new Map(pending.map((p) => [normalizeTitleKey(p.showId, p.title), p]));

  const mergedEpisodes = [...(indexData.episodes || [])];
  const indexById = new Map(mergedEpisodes.map((e, i) => [e.id, i]));
  const indexByGuid = new Map(
    mergedEpisodes.filter((e) => e.guid).map((e, i) => [String(e.guid), i])
  );
  const indexByTitle = new Map(
    mergedEpisodes.map((e, i) => [normalizeTitleKey(e.showId, e.title), i])
  );

  const consumedGuids = new Set();
  const consumedTitleKeys = new Set();
  let inserted = 0;
  let updated = 0;

  for (const item of items) {
    const showMeta = showMap.get(item.showId);
    if (!showMeta) {
      throw new Error(`未知 showId: "${item.showId}" (title: ${item.title})`);
    }

    const tKey = normalizeTitleKey(item.showId, item.title);
    const pendingRec =
      (item.guid && pendingByGuid.get(String(item.guid))) || pendingByTitle.get(tKey) || null;

    const guid = String(item.guid || pendingRec?.guid || '');
    const epLabel = String(item.ep || pendingRec?.ep || extractEpisodeNumber(item.title));
    const finalTitle = String(item.title || pendingRec?.title || '').trim();
    const summary = String(item.summary || '').trim();
    const domains = Array.isArray(item.domains) ? item.domains : [];
    const era = item.era === undefined ? null : item.era;
    const tags = Array.isArray(item.tags) ? item.tags.filter(Boolean) : [];
    const highlights = Array.isArray(item.highlights) ? item.highlights.filter(Boolean) : [];

    if (!finalTitle || !summary) {
      throw new Error(`条目缺少 title 或 summary: ${JSON.stringify(item).slice(0, 120)}`);
    }
    if (tags.length === 0) {
      throw new Error(`条目 "${finalTitle}" 的 tags 不能为空`);
    }
    if (domains.length === 0 || domains.some((d) => !validDomains.has(d))) {
      throw new Error(`条目 "${finalTitle}" 的 domains 非法: ${JSON.stringify(domains)}`);
    }
    if (era !== null && !validEras.has(era)) {
      throw new Error(`条目 "${finalTitle}" 的 era 非法: "${era}"`);
    }

    const existingPos =
      (guid ? indexByGuid.get(guid) : undefined) ??
      (item.id ? indexById.get(item.id) : undefined) ??
      indexByTitle.get(tKey);

    let epId = item.id || (existingPos !== undefined ? mergedEpisodes[existingPos].id : makeEpisodeId(showMeta.id, epLabel, guid || finalTitle));
    if (existingPos === undefined && indexById.has(epId)) {
      epId = makeEpisodeId(showMeta.id, '', guid || finalTitle);
    }

    const record = {
      id: epId,
      ...(guid ? { guid } : {}),
      showId: showMeta.id,
      show: showMeta.name,
      ep: epLabel,
      title: finalTitle,
      date: item.date || pendingRec?.date || '',
      duration: item.duration || pendingRec?.duration || '',
      host: item.host || pendingRec?.host || showMeta.host,
      guests: Array.isArray(item.guests) ? item.guests.filter(Boolean) : [],
      domains,
      era,
      summary,
      highlights,
      tags,
      entities: Array.isArray(item.entities) ? item.entities.filter(Boolean) : [],
      books: Array.isArray(item.books) ? item.books.filter(Boolean) : [],
      appleUrl: item.appleUrl || pendingRec?.appleUrl || '',
      showXyzUrl: item.showXyzUrl || pendingRec?.showXyzUrl || showMeta.xiaoyuzhouUrl || '',
      searchQuery: item.searchQuery || pendingRec?.searchQuery || buildSearchQuery(showMeta.name, epLabel, finalTitle),
    };

    if (existingPos !== undefined) {
      mergedEpisodes[existingPos] = record;
      updated += 1;
    } else {
      const nextPos = mergedEpisodes.length;
      mergedEpisodes.push(record);
      indexById.set(record.id, nextPos);
      if (guid) indexByGuid.set(guid, nextPos);
      indexByTitle.set(tKey, nextPos);
      inserted += 1;
    }

    if (guid) consumedGuids.add(guid);
    consumedTitleKeys.add(tKey);
  }

  mergedEpisodes.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  const nextIndex = {
    meta: {
      title: '一听 · 播客主题索引库',
      mode: 'curated',
      updatedAt: getTodayShanghai(),
      note: `覆盖 ${sources.shows.length} 档中文播客 · 由 Muse 增量同步与上位概念打标维护`,
    },
    synonyms: sources.taxonomy?.synonyms || {},
    shows: sources.shows.map((s) => ({
      id: s.id,
      name: s.name,
      host: s.host,
      accent: s.accent,
      tagline: s.tagline,
      appleId: s.appleId || null,
      rssUrl: s.rssUrl || '',
      xiaoyuzhouUrl: s.xiaoyuzhouUrl || '',
    })),
    eras: sources.taxonomy?.eras || [],
    episodes: mergedEpisodes,
  };

  writeJson(INDEX_PATH, nextIndex);
  writeJson(META_PATH, buildPodcastMeta(nextIndex));

  const remainingPending = pending.filter(
    (p) => !consumedGuids.has(String(p.guid)) && !consumedTitleKeys.has(normalizeTitleKey(p.showId, p.title))
  );
  if (remainingPending.length > 0) {
    writeJson(PENDING_PATH, remainingPending);
  } else if (fs.existsSync(PENDING_PATH)) {
    fs.unlinkSync(PENDING_PATH);
  }

  console.log(
    `合并完成: 新增 ${inserted} 期，更新 ${updated} 期，索引库总计 ${mergedEpisodes.length} 期，剩余 pending ${remainingPending.length} 期。`
  );
}

async function cmdAddShow(opts) {
  const term = opts.positional.join(' ').trim();
  if (!term) {
    console.error('用法: node scripts/podcast-sync.mjs add-show "<节目名>"');
    process.exit(1);
  }

  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=podcast&country=cn&limit=5`;
  const data = await fetchJson(url);
  const results = (data.results || []).slice(0, 3);

  if (results.length === 0) {
    console.log(`未在 Apple Podcasts 中国区找到「${term}」。`);
    return;
  }

  console.log(`搜索「${term}」Top ${results.length} 结果：\n`);
  results.forEach((r, idx) => {
    const snippet = {
      id: 'replace_with_short_id',
      name: r.collectionName,
      host: r.artistName,
      accent: '#6366f1',
      tagline: '',
      appleId: r.collectionId,
      rssUrl: r.feedUrl && !String(r.feedUrl).includes('xyzfm.space') ? r.feedUrl : '',
      preferRss: false,
      xiaoyuzhouUrl: '',
    };
    console.log(`--- 候选 ${idx + 1} (${r.trackCount || 0} 期) ---`);
    console.log(JSON.stringify(snippet, null, 2));
  });
}

function cmdValidate() {
  const sources = readJson(SOURCES_PATH);
  const indexData = readJson(INDEX_PATH);
  const validShows = new Set((sources.shows || []).map((s) => s.id));
  const validDomains = new Set(sources.taxonomy?.domains || []);
  const validEras = new Set(sources.taxonomy?.eras || []);

  const seenIds = new Set();
  const seenGuids = new Set();
  const counts = {};
  for (const s of sources.shows || []) counts[s.id] = 0;

  const errors = [];

  for (const ep of indexData.episodes || []) {
    if (!ep.id || !ep.showId || !ep.title || !ep.summary) {
      errors.push(`缺少必要字段: ${ep.id || ep.title}`);
    }
    if (seenIds.has(ep.id)) errors.push(`重复 id: ${ep.id}`);
    seenIds.add(ep.id);

    if (ep.guid) {
      if (seenGuids.has(ep.guid)) errors.push(`重复 guid: ${ep.guid}`);
      seenGuids.add(ep.guid);
    }

    if (!validShows.has(ep.showId)) errors.push(`未知 showId: ${ep.showId} (${ep.id})`);
    else counts[ep.showId] += 1;

    if (!Array.isArray(ep.tags) || ep.tags.length === 0) errors.push(`缺少 tags: ${ep.id}`);
    if (!Array.isArray(ep.highlights)) errors.push(`highlights 须为数组: ${ep.id}`);

    if (!Array.isArray(ep.domains) || ep.domains.length === 0) {
      errors.push(`缺少 domains: ${ep.id}`);
    } else {
      for (const d of ep.domains) {
        if (!validDomains.has(d)) errors.push(`非法 domain "${d}" in ${ep.id}`);
      }
    }

    if (ep.era !== null && ep.era !== undefined && !validEras.has(ep.era)) {
      errors.push(`非法 era "${ep.era}" in ${ep.id}`);
    }
  }

  console.log(`索引统计: ${(sources.shows || []).length} 档节目，共 ${(indexData.episodes || []).length} 期单集`);
  for (const s of sources.shows || []) {
    console.log(`  - ${s.id.padEnd(6)} ${s.name}: ${counts[s.id] || 0} 期`);
  }

  if (fs.existsSync(META_PATH)) {
    const metaData = readJson(META_PATH);
    if (
      metaData.showCount !== (indexData.shows || []).length ||
      metaData.episodeCount !== (indexData.episodes || []).length
    ) {
      errors.push(
        `podcast-meta.json 与 podcast-index.json 不一致 (meta: ${metaData.showCount}/${metaData.episodeCount}, index: ${(indexData.shows || []).length}/${(indexData.episodes || []).length})`
      );
    } else {
      console.log(
        `轻量索引: data/podcast-meta.json 一致 (${metaData.showCount} 档 / ${metaData.episodeCount} 期 / ${metaData.guestCount} 位嘉宾)`
      );
    }
  } else {
    console.log('提示: 尚未生成 data/podcast-meta.json');
  }

  if (errors.length > 0) {
    console.error('\n校验失败：');
    errors.forEach((e) => console.error(`  ✗ ${e}`));
    process.exit(1);
  }
  console.log('\n✓ 校验通过，0 错误。');
}

// ==================== 入口 ====================
async function main() {
  const [cmd = 'help', ...rest] = process.argv.slice(2);
  const opts = parseFlags(rest);

  if (cmd === 'fetch') await cmdFetch(opts);
  else if (cmd === 'batch') cmdBatch(opts);
  else if (cmd === 'merge') cmdMerge(opts);
  else if (cmd === 'add-show') await cmdAddShow(opts);
  else if (cmd === 'validate') cmdValidate();
  else {
    console.log(`Muse 播客索引同步 CLI

用法:
  node scripts/podcast-sync.mjs fetch [--limit-per-show 10] [--show <id>] [--all]
  node scripts/podcast-sync.mjs batch [--size 10] [--json-only]
  node scripts/podcast-sync.mjs merge <batch-file.json | ->
  node scripts/podcast-sync.mjs add-show "<节目名>"
  node scripts/podcast-sync.mjs validate`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
