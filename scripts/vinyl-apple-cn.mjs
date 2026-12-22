#!/usr/bin/env node
/**
 * 为 data/albums.json 严格检索并校验 Apple Music 国区（/cn/album/...）直达链接（零外部依赖）
 *
 * 背景：
 *   - itunes.apple.com/search?country=cn 对音乐搜索恒返回 0（国区无 iTunes Store 购曲）
 *   - itunes.apple.com/lookup?id=<collectionId>&country=cn 有效且支持逗号批量查询，返回权威 /cn/ 链接
 *
 * 用法：
 *   node scripts/vinyl-apple-cn.mjs --dry-run [--refresh]
 *   node scripts/vinyl-apple-cn.mjs --apply   [--refresh]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const ALBUMS_PATH = path.join(ROOT_DIR, 'data/albums.json');

const CJK_RE = /[\u4e00-\u9fa5]/;
const SIMP_TO_TRAD_MAP = {
  窦: '竇',
  唯: '唯',
  黑: '黑',
  梦: '夢',
  崔: '崔',
  健: '健',
  新: '新',
  长: '長',
  征: '征',
  路: '路',
  上: '上',
  的: '的',
  摇: '搖',
  滚: '滾',
  万: '萬',
  能: '能',
  青: '青',
  年: '年',
  旅: '旅',
  店: '店',
  介: '介',
  乎: '乎',
  法: '法',
  国: '國',
  与: '與',
  旺: '旺',
  角: '角',
  诗: '詩',
  意: '意',
};

const TRAD_TO_SIMP_MAP = Object.fromEntries(
  Object.entries(SIMP_TO_TRAD_MAP)
    .filter(([s, t]) => s !== t)
    .map(([s, t]) => [t, s])
);

function toTrad(str) {
  return Array.from(String(str || ''), (ch) => SIMP_TO_TRAD_MAP[ch] || ch).join('');
}

function toSimp(str) {
  return Array.from(String(str || ''), (ch) => TRAD_TO_SIMP_MAP[ch] || ch).join('');
}

function stripEditionSuffix(str) {
  return String(str || '')
    .replace(
      /\s*[\(\[]\s*(?:\d{4}\s*)?(?:\d+(?:st|nd|rd|th)\s+anniversary\s*)?(?:super\s+|expanded\s+|legacy\s+|special\s+|collector'?s\s+)?(?:remaster(?:ed)?|deluxe|edition|mix|anniversary|version|mono|stereo|reissue|bonus)[^\)\]]*[\)\]]/gi,
      ''
    )
    .trim();
}

function normArtist(str) {
  return toSimp(str)
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/\band\b/g, '')
    .replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
}

function normAlbum(str) {
  return toSimp(stripEditionSuffix(str))
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
}

function cleanCnUrl(url) {
  if (typeof url !== 'string' || !/^https:\/\/music\.apple\.com\/cn\/album\//i.test(url)) return '';
  try {
    const parsed = new URL(url);
    parsed.searchParams.delete('uo');
    return parsed.toString();
  } catch (_) {
    return '';
  }
}

const BAD_WORDS_RE = /\b(karaoke|tribute|instrumental|cover|covers|soundalike|lullaby|piano version|made famous|remake|ringtone)\b/i;

function scoreCandidate(album, cand) {
  if (!cand || !cand.collectionId || !cand.collectionName || !cand.artistName) return -999;

  const targetArtist = normArtist(album.artist);
  const targetTitle = normAlbum(album.title);
  const candArtist = normArtist(cand.artistName);
  const candTitleRaw = cand.collectionName;
  const candTitle = normAlbum(candTitleRaw);

  // Special handling for White Album ("The Beatles")
  const isWhiteAlbum = album.id === 'the-beatles-white-album';
  // Special handling for Velvet Underground & Nico
  const artistMatch =
    candArtist === targetArtist ||
    (targetArtist.includes('jimihendrix') && candArtist.includes('jimihendrix')) ||
    (targetArtist.includes('velvetunderground') && candArtist.includes('velvetunderground')) ||
    (targetArtist === 'beatles' && candArtist === 'beatles');

  if (!artistMatch) return -999;

  let titleMatch = false;
  let score = 0;

  if (candTitle === targetTitle) {
    titleMatch = true;
    score += 100;
  } else if (
    isWhiteAlbum &&
    (candTitle === 'beatles' || candTitle === 'beatleswhitealbum' || candTitle === 'whitealbum')
  ) {
    titleMatch = true;
    score += 100;
  } else if (
    album.id === 'ziggy-stardust' &&
    candTitle.startsWith('riseandfallofziggystardust')
  ) {
    titleMatch = true;
    score += 95;
  } else if (
    album.id === 'omnipotent-youth-society' &&
    (candTitle === '万能青年旅店' || candTitle === 'omnipotentyouthsociety')
  ) {
    titleMatch = true;
    score += 100;
  } else if (
    targetTitle.length >= 4 &&
    (candTitle.startsWith(targetTitle) || candTitle.includes(targetTitle))
  ) {
    // Reject obvious unrelated compilations like "Best of The Doors" or "S&M2"
    if (/best of|greatest hits|essential|anthology|collection|singles|box set|super deluxe/i.test(candTitleRaw)) {
      if (!/super deluxe/i.test(candTitleRaw)) return -999;
    }
    titleMatch = true;
    score += 60;
  }

  if (!titleMatch) return -999;

  if (BAD_WORDS_RE.test(candTitleRaw) || BAD_WORDS_RE.test(cand.artistName)) return -999;
  if (/-\s*single$/i.test(candTitleRaw) && (album.tracks?.length || 0) >= 5) return -999;
  if (/\blive\b/i.test(candTitleRaw) && !/\blive\b/i.test(album.title)) score -= 50;
  if (/\bsuper deluxe\b/i.test(candTitleRaw)) score -= 12;
  if (/\bdeluxe\b/i.test(candTitleRaw)) score -= 4;
  if (/\b(remaster|remastered|mix|anniversary)\b/i.test(candTitleRaw)) score += 3;

  const expectedTracks = album.tracks?.length || 0;
  const candTracks = Number(cand.trackCount || 0);
  if (expectedTracks >= 5 && candTracks > 0 && candTracks < 5) return -999;
  if (expectedTracks > 0 && candTracks === expectedTracks) score += 20;
  else if (expectedTracks > 0 && Math.abs(candTracks - expectedTracks) <= 2) score += 10;

  // Prefer cleaner shorter titles (standard edition over mega box sets)
  if (candTitleRaw.length > album.title.length + 30) score -= 5;

  return score;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchItunesJson(url, retries = 3) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(15000),
        headers: {
          'User-Agent': 'DevHubVinylAppleCn/1.0',
          Accept: 'application/json',
        },
      });
      if (res.status === 403 || res.status === 429) {
        const waitMs = attempt * 8000;
        console.warn(`  [rate-limit ${res.status}] waiting ${waitMs / 1000}s before retry ${attempt}/${retries}...`);
        await sleep(waitMs);
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (attempt === retries) throw err;
      await sleep(attempt * 3000);
    }
  }
  return { results: [] };
}

function buildSearchPlans(album) {
  const isCjk = CJK_RE.test(`${album.artist} ${album.title}`);
  if (isCjk) {
    const raw = `${album.artist} ${album.title}`;
    const trad = toTrad(raw);
    const plans = [
      { country: 'hk', term: raw },
      ...(trad !== raw ? [{ country: 'hk', term: trad }] : []),
      { country: 'tw', term: trad },
      { country: 'us', term: album.itunesQuery || raw },
    ];
    return plans;
  }
  const cleanTitle = album.title;
  return [
    { country: 'us', term: `${album.artist} ${cleanTitle}` },
    { country: 'gb', term: `${album.artist} ${cleanTitle}` },
    { country: 'hk', term: `${album.artist} ${cleanTitle}` },
  ];
}

async function searchCandidatesForAlbum(album) {
  const bestMap = new Map();
  const plans = buildSearchPlans(album);

  for (let i = 0; i < plans.length; i++) {
    const { country, term } = plans[i];
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&country=${country}&media=music&entity=album&limit=15`;
    await sleep(2300);
    const json = await fetchItunesJson(url);
    const list = json.results || [];
    for (const cand of list) {
      const s = scoreCandidate(album, cand);
      if (s > 0) {
        const prev = bestMap.get(cand.collectionId);
        if (!prev || s > prev.score) {
          bestMap.set(cand.collectionId, { score: s, cand });
        }
      }
    }
    // If we already have a strong exact match, stop searching extra storefronts
    const top = Array.from(bestMap.values()).sort((a, b) => b.score - a.score)[0];
    if (top && top.score >= 100) break;
  }

  return Array.from(bestMap.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
}

async function batchLookupCn(collectionIds) {
  const map = new Map();
  const uniqueIds = Array.from(new Set(collectionIds.filter(Boolean)));
  const BATCH_SIZE = 20;
  for (let i = 0; i < uniqueIds.length; i += BATCH_SIZE) {
    const batch = uniqueIds.slice(i, i + BATCH_SIZE);
    const url = `https://itunes.apple.com/lookup?id=${batch.join(',')}&country=cn`;
    if (i > 0) await sleep(1500);
    const json = await fetchItunesJson(url);
    for (const r of json.results || []) {
      if (r.collectionId && r.collectionViewUrl) {
        const cleaned = cleanCnUrl(r.collectionViewUrl);
        if (cleaned) {
          map.set(r.collectionId, {
            url: cleaned,
            artistName: r.artistName || '',
            collectionName: r.collectionName || '',
            trackCount: r.trackCount || 0,
          });
        }
      }
    }
  }
  return map;
}

async function main() {
  const argv = process.argv.slice(2);
  const apply = argv.includes('--apply');
  const refresh = argv.includes('--refresh');
  const dryRun = argv.includes('--dry-run') || !apply;

  const albums = JSON.parse(fs.readFileSync(ALBUMS_PATH, 'utf8'));
  const targets = albums.filter((a) => refresh || !cleanCnUrl(a.appleMusicUrl));
  console.log(`Total albums: ${albums.length}, targets to resolve: ${targets.length} (mode: ${dryRun ? 'dry-run' : 'apply'})`);

  const albumCandidates = new Map();
  const allIds = [];

  for (let i = 0; i < targets.length; i++) {
    const a = targets[i];
    process.stdout.write(`[${String(i + 1).padStart(2, '0')}/${targets.length}] searching ${a.id} (${a.artist} - ${a.title}) ... `);
    try {
      const cands = await searchCandidatesForAlbum(a);
      albumCandidates.set(a.id, cands);
      cands.forEach((c) => allIds.push(c.cand.collectionId));
      console.log(`${cands.length} valid cand(s)${cands[0] ? ` [top: ${cands[0].cand.artistName} - ${cands[0].cand.collectionName} (${cands[0].cand.collectionId}, score=${cands[0].score})]` : ''}`);
    } catch (err) {
      console.log(`ERROR: ${err.message}`);
      albumCandidates.set(a.id, []);
    }
  }

  console.log(`\nBatch verifying ${new Set(allIds).size} candidate collection IDs in CN storefront...`);
  const cnMap = await batchLookupCn(allIds);

  let matchedCount = 0;
  let missed = [];

  for (const a of targets) {
    const cands = albumCandidates.get(a.id) || [];
    let picked = null;
    for (const c of cands) {
      const cn = cnMap.get(c.cand.collectionId);
      if (cn) {
        picked = { ...cn, collectionId: c.cand.collectionId, score: c.score };
        break;
      }
    }
    if (picked) {
      matchedCount += 1;
      a.appleMusicUrl = picked.url;
      console.log(`OK   [${a.id}] ${a.artist} - ${a.title}  =>  ${picked.artistName} - ${picked.collectionName} (${picked.trackCount}t) | ${picked.url}`);
    } else {
      missed.push({ id: a.id, artist: a.artist, title: a.title, cands: cands.map((c) => `${c.cand.artistName}-${c.cand.collectionName}(${c.cand.collectionId})`) });
      console.log(`MISS [${a.id}] ${a.artist} - ${a.title} (cands: ${cands.length})`);
    }
  }

  console.log(`\nResult: matched=${matchedCount}, missed=${missed.length}`);
  if (missed.length) {
    console.log('Missed list:');
    missed.forEach((m) => console.log(`  - ${m.id}: ${m.artist} - ${m.title} | cands: ${m.cands.join('; ')}`));
  }

  if (!dryRun) {
    fs.writeFileSync(ALBUMS_PATH, JSON.stringify(albums, null, 2) + '\n', 'utf8');
    console.log(`\nUpdated ${ALBUMS_PATH}`);
  } else {
    console.log('\nDry-run complete (file not modified). Use --apply to write data/albums.json.');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
