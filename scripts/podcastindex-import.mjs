#!/usr/bin/env node
/**
 * Podcast Index 回填导入：把 8 档 xyzfm 节目的 pre-200 老存量拉进待打标队列。
 *
 * 背景：Apple Lookup 单档上限最近 200 期；xyzfm RSS 是 IP 白名单制，
 * 住宅/机房 IP 均被拦。Podcast Index（2026-12-06 Nick 拍板试用，Hana 用
 * hry777@muse.ai 注册的免费只读 key）收录了这 8 档接近开播期的全量，
 * 是唯一已验证的回填通道；新期仍走 Apple（PI 收录滞后约 2–3 周）。
 *
 * 用法：
 *   node scripts/podcastindex-import.mjs --dry-run [--show hzhy]
 *   node scripts/podcastindex-import.mjs --apply   [--show hzhy]
 *
 * 默认只演练不写盘；--apply 才把净新增写入 data/podcast-pending.json。
 * 去重三层：PI 批次内按归一化标题去重（PI 原始条目含重复/重发，忽左忽右
 * 846 条原始仅 665 个唯一标题）、已入库（guid 或归一化标题）、已有 pending。
 * 队列排序与 podcast-sync.mjs 的 fetch 一致：忽左忽右严格优先，组内日期倒序。
 * 凭据只读 ../.podcastindex.env（0600），绝不打印、不入 git、不入聊天。
 * 仅对 8 个指定 feed 各发 1 次 byfeedid 请求，不爬全库（遵守 PI ToS）。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanText, normalizeTitleKey } from './podcast-sync.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const INDEX_PATH = path.join(ROOT_DIR, 'data/podcast-index.json');
const PENDING_PATH = path.join(ROOT_DIR, 'data/podcast-pending.json');
const SOURCES_PATH = path.join(ROOT_DIR, 'data/podcast-sources.json');
const ENV_PATH = path.resolve(ROOT_DIR, '..', '.podcastindex.env');

// PI feed id（2026-12-07 实测 search/byterm + episodes/byfeedid 核对）：
// 括号内为 PI 原始条目数；忽左忽右 846 条去重后约 665 个唯一标题，与小宇宙 662 期基本吻合。
const FEEDS = {
  hzhy: 887080, // 忽左忽右，xyzfm，846 条，最老 2018-01-28
  dygcj: 1064748, // 东亚观察局，xyzfm，344 条，最老 2020-04-28
  bjl: 5865314, // 边角聊，leftovertalk RSS，239 条，最老 2022-11-28
  lsxr: 6417525, // 历史学人，xyzfm，158 条，最老 2023-04-01
  rzl: 5647718, // 日知录，xyzfm，124 条，最老 2020-08-10
  gfey: 1064284, // 鼓腹而游，justpodmedia RSS，65 条，最老 2020-05-29
  gdx: 7620321, // 怪东西 Weird History，xyzfm，49 条，最老 2025-12-12
  syj: 7775333, // 时雨集，xyzfm，17 条，最老 2026-02-20
};

function readJson(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

function loadCredentials() {
  const raw = fs.readFileSync(ENV_PATH, 'utf8');
  const env = Object.fromEntries(
    raw.split('\n').filter((l) => l.includes('=')).map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
  );
  const key = env.PI_API_KEY || env.API_KEY;
  const secret = env.PI_API_SECRET || env.API_SECRET;
  if (!key || !secret) throw new Error(`Podcast Index 凭据缺失：${ENV_PATH}`);
  return { key, secret };
}

function authHeaders({ key, secret }) {
  const date = String(Math.floor(Date.now() / 1000));
  const hash = crypto.createHash('sha1').update(key + secret + date).digest('hex');
  return {
    'X-Auth-Date': date,
    'X-Auth-Key': key,
    Authorization: hash,
    'User-Agent': 'NicksHubPodcastSync/1.0',
  };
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

function formatDate(unixSeconds) {
  if (!unixSeconds) return '';
  const d = new Date(Number(unixSeconds) * 1000);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function buildSearchQuery(showName, epLabel, title) {
  const cleanTitle = String(title || '')
    .replace(/^(?:Vol\.?|EP\.?|#)?\s*\d+[\s｜|·.、:：-]*/i, '')
    .trim();
  const shortTitle = cleanTitle.split(/[：:｜|？?—\-]/)[0].trim().slice(0, 18);
  return /^\d+$/.test(epLabel)
    ? `${showName} ${epLabel} ${shortTitle}`.trim()
    : `${showName} ${shortTitle}`.trim();
}

async function fetchFeedEpisodes(creds, feedId) {
  const url = `https://api.podcastindex.org/api/1.0/episodes/byfeedid?id=${feedId}&max=1000`;
  const res = await fetch(url, {
    headers: authHeaders(creds),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Podcast Index HTTP ${res.status} (feed ${feedId})`);
  const data = await res.json();
  return data.items || [];
}

function toPending(show, item) {
  const title = cleanText(item.title);
  const ep = item.episode ? String(item.episode) : extractEpisodeNumber(title);
  const durationSec = Number(item.duration);
  return {
    guid: String(item.guid || `${show.id}:${title}`),
    showId: show.id,
    show: show.name,
    ep,
    title,
    date: formatDate(item.datePublished),
    duration: durationSec ? `${Math.max(1, Math.round(durationSec / 60))}m` : '',
    host: show.host,
    appleUrl: '',
    showXyzUrl: show.xiaoyuzhouUrl || '',
    searchQuery: buildSearchQuery(show.name, ep, title),
    rawNotes: cleanText(item.description || '').slice(0, 1200),
    sourceType: 'podcast-index',
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const apply = argv.includes('--apply');
  const dryRun = argv.includes('--dry-run') || !apply;
  const showIdx = argv.indexOf('--show');
  const showArg = showIdx >= 0 ? argv[showIdx + 1] || '' : '';
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('用法:\n  node scripts/podcastindex-import.mjs --dry-run [--show hzhy]\n  node scripts/podcastindex-import.mjs --apply   [--show hzhy]');
    return;
  }

  const creds = loadCredentials();
  const sources = readJson(SOURCES_PATH);
  const showMap = new Map((sources.shows || []).map((s) => [s.id, s]));
  const indexData = readJson(INDEX_PATH, { episodes: [] });
  const existingPending = readJson(PENDING_PATH, []);

  const existingGuids = new Set();
  const existingTitleKeys = new Set();
  for (const ep of indexData.episodes || []) {
    if (ep.guid) existingGuids.add(String(ep.guid));
    existingTitleKeys.add(normalizeTitleKey(ep.showId, ep.title));
  }
  const pendingMap = new Map();
  for (const p of existingPending) pendingMap.set(p.guid, p);
  const pendingTitleKeys = new Set(
    existingPending.map((p) => normalizeTitleKey(p.showId, p.title)),
  );

  const showIds = showArg ? [showArg] : Object.keys(FEEDS);
  let totalRaw = 0;
  let totalNew = 0;
  const perShow = [];

  for (const showId of showIds) {
    const show = showMap.get(showId);
    const feedId = FEEDS[showId];
    if (!show || !feedId) {
      console.error(`跳过未知节目: ${showId}`);
      continue;
    }
    const items = await fetchFeedEpisodes(creds, feedId);
    totalRaw += items.length;

    // 批次内按归一化标题去重：同标题多条时留 rawNotes 最长的（打标素材最全），再按日期取新。
    const byTitle = new Map();
    for (const item of items) {
      const rec = toPending(show, item);
      if (!rec.title) continue;
      const tKey = normalizeTitleKey(showId, rec.title);
      const prev = byTitle.get(tKey);
      if (!prev || rec.rawNotes.length > prev.rawNotes.length) byTitle.set(tKey, rec);
    }

    let added = 0;
    let skippedIndexed = 0;
    let skippedPending = 0;
    for (const rec of byTitle.values()) {
      const tKey = normalizeTitleKey(showId, rec.title);
      if (existingGuids.has(rec.guid) || existingTitleKeys.has(tKey)) {
        skippedIndexed += 1;
        continue;
      }
      if (pendingTitleKeys.has(tKey) || pendingMap.has(rec.guid)) {
        skippedPending += 1;
        continue;
      }
      pendingMap.set(rec.guid, rec);
      pendingTitleKeys.add(tKey);
      added += 1;
    }
    totalNew += added;
    perShow.push({ showId, name: show.name, raw: items.length, unique: byTitle.size, added, skippedIndexed, skippedPending });
    console.log(
      `[${showId}] ${show.name}: PI 原始 ${items.length} 条 | 唯一标题 ${byTitle.size} | 净新增 ${added} | 已入库跳过 ${skippedIndexed} | 已在队列跳过 ${skippedPending}`,
    );
    await new Promise((r) => setTimeout(r, 300));
  }

  const showRank = (ep) => (ep.showId === 'hzhy' ? 0 : 1);
  const nextPending = Array.from(pendingMap.values()).sort(
    (a, b) => showRank(a) - showRank(b) || (b.date || '').localeCompare(a.date || ''),
  );

  if (dryRun) {
    console.log(`\n演练模式（未写盘）: PI 原始共 ${totalRaw} 条，净新增 ${totalNew} 期；写入后 pending 队列共 ${nextPending.length} 期。`);
    console.log('确认无误后用 --apply 执行写入。');
    return;
  }

  writeJson(PENDING_PATH, nextPending);
  console.log(`\n已写入: 本次净新增 ${totalNew} 期，当前 pending 队列共 ${nextPending.length} 期。`);
  console.log('下一步按 podcast-sync 节奏（周三、周六每轮约 60 期）打标，忽左忽右优先。');
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
