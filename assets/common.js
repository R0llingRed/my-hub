import { SITE_CONFIG } from '../config.js';

const TIME_ZONE = SITE_CONFIG.timeZone || 'Asia/Shanghai';
const DAY_MS = 86400 * 1000;
// 固定参考起始日（2026-01-01），用于确定性每日轮换
const EPOCH_DAY = Math.floor(Date.UTC(2026, 0, 1) / DAY_MS);

const shanghaiPartsFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  weekday: 'short',
  hour12: false,
});

const WEEKDAY_MAP = {
  Sun: '周日',
  Mon: '周一',
  Tue: '周二',
  Wed: '周三',
  Thu: '周四',
  Fri: '周五',
  Sat: '周六',
};

function getZonedParts(dateObj) {
  const parts = {};
  for (const p of shanghaiPartsFmt.formatToParts(dateObj)) {
    parts[p.type] = p.value;
  }
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return {
    year: Number(parts.year),
    month: parts.month,
    day: parts.day,
    hour,
    minute: parts.minute,
    second: parts.second,
    weekday: WEEKDAY_MAP[parts.weekday] || '',
  };
}

/**
 * 获取上海地区（Asia/Shanghai）日期与时间信息
 */
export function getShanghaiDate(offsetDays = 0) {
  const now = new Date();
  const target = new Date(now.getTime() + offsetDays * DAY_MS);
  const p = getZonedParts(target);
  const nowP = getZonedParts(now);

  const dayNumber = Math.floor(Date.UTC(p.year, Number(p.month) - 1, Number(p.day)) / DAY_MS);
  const elapsedSecToday =
    Number(nowP.hour) * 3600 + Number(nowP.minute) * 60 + Number(nowP.second);
  const msUntilMidnight = Math.max(0, (86400 - elapsedSecToday) * 1000);

  return {
    year: p.year,
    month: p.month,
    day: p.day,
    weekday: p.weekday,
    dayNumber,
    dateStr: `${p.year}-${p.month}-${p.day}`,
    yyyymmdd: `${p.year}${p.month}${p.day}`,
    displayDate: `${p.year}.${p.month}.${p.day} ${p.weekday}`,
    timeStr: `${p.hour}:${p.minute}:${p.second}`,
    msUntilMidnight,
  };
}

// 兼容旧引用名
export const getBeijingDate = getShanghaiDate;

/**
 * 将 ISO 时间转换为上海时间的日期字符串与时分
 */
export function formatShanghaiEventTime(isoStr) {
  if (!isoStr) return { dateStr: '', hm: '待定', mdhm: '待定' };
  const p = getZonedParts(new Date(isoStr));
  return {
    dateStr: `${p.year}-${p.month}-${p.day}`,
    hm: `${p.hour}:${p.minute}`,
    mdhm: `${p.month}-${p.day} ${p.hour}:${p.minute}`,
  };
}

/**
 * HTML 转义，防止外部 Feed 内容注入
 */
export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 剪贴板写入（兼容局域网 HTTP 预览环境的降级复制）
 */
export async function copyText(text) {
  const value = String(text ?? '');
  if (navigator.clipboard?.writeText && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch (_) {
      // fall through to execCommand fallback
    }
  }
  const ta = document.createElement('textarea');
  ta.value = value;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  ta.style.pointerEvents = 'none';
  document.body.appendChild(ta);
  ta.select();
  ta.setSelectionRange(0, value.length);
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch (_) {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

/**
 * 根据上海时间日期确定性地选出当天的索引（支持 salt 避免不同模块同索引同步）
 */
export function getDailyItemIndex(total, offsetDays = 0, salt = 0) {
  if (!total) return 0;
  const { dayNumber } = getBeijingDate(offsetDays);
  const diff = dayNumber - EPOCH_DAY + salt;
  return ((diff % total) + total) % total;
}

/**
 * 根据北京时间日期确定性地选出当天的专辑索引
 */
export function getDailyAlbumIndex(totalAlbums, offsetDays = 0) {
  return getDailyItemIndex(totalAlbums, offsetDays, 0);
}

/**
 * 格式化倒计时 HH:MM:SS
 */
export function formatCountdown(ms) {
  const totalSec = Math.floor(ms / 1000);
  const h = String(Math.floor(totalSec / 3600)).padStart(2, '0');
  const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
  const s = String(totalSec % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

export const TIME_MODE_PREF_KEY = 'hub_time_mode_v1';
const VALID_TIME_PREFS = ['auto', 'morning', 'night'];
const timeModeListeners = new Set();
let timeStorageBound = false;

export function getTimeModePref() {
  try {
    const val = localStorage.getItem(TIME_MODE_PREF_KEY) || 'auto';
    return VALID_TIME_PREFS.includes(val) ? val : 'auto';
  } catch (_) {
    return 'auto';
  }
}

export function resolveEffectiveTimeMode(pref = getTimeModePref()) {
  if (pref === 'morning' || pref === 'night') return pref;
  const sh = getShanghaiDate(0);
  const hour = Number((sh.timeStr || '12:00:00').split(':')[0]);
  if (hour >= 6 && hour < 12) return 'morning';
  if (hour >= 21 || hour < 6) return 'night';
  return 'day';
}

function updateTopbarTimeToggle(pref, effectiveMode) {
  if (typeof document === 'undefined') return;
  const btn = document.getElementById('topbarTimeToggle');
  if (!btn) return;
  const icon = effectiveMode === 'morning' ? '☀' : effectiveMode === 'night' ? '📻' : '⚡';
  const modeName = effectiveMode === 'morning' ? '早报模式' : effectiveMode === 'night' ? '深夜电台' : '专注工作台';
  if (pref === 'auto') {
    btn.textContent = `${icon} 自动`;
    btn.title = `当前：${modeName}（按上海时间自动）· 点击切换 自动 / 早报 / 深夜`;
  } else if (pref === 'morning') {
    btn.textContent = '☀ 早报';
    btn.title = '当前：早报模式（手动锁定）· 点击切换为深夜电台';
  } else {
    btn.textContent = '📻 深夜';
    btn.title = '当前：深夜电台（手动锁定）· 点击恢复自动模式';
  }
}

export function applyGlobalTimeMode() {
  const pref = getTimeModePref();
  const effectiveMode = resolveEffectiveTimeMode(pref);
  if (typeof document !== 'undefined' && document.body?.classList) {
    document.body.classList.remove('mode-morning', 'mode-day', 'mode-night');
    document.body.classList.add(`mode-${effectiveMode}`);
  }
  updateTopbarTimeToggle(pref, effectiveMode);
  for (const fn of timeModeListeners) {
    try {
      fn({ pref, mode: effectiveMode });
    } catch (_) {}
  }
  return { pref, mode: effectiveMode };
}

export function setTimeModePref(nextPref) {
  const safe = VALID_TIME_PREFS.includes(nextPref) ? nextPref : 'auto';
  try {
    localStorage.setItem(TIME_MODE_PREF_KEY, safe);
  } catch (_) {}
  return applyGlobalTimeMode();
}

export function onTimeModeChange(listener) {
  if (typeof listener !== 'function') return () => {};
  timeModeListeners.add(listener);
  return () => timeModeListeners.delete(listener);
}

function mountTopbarTimeToggle(dateEl) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
  // 首页已有完整的时段切换状态条，子页面在顶部时钟旁挂载紧凑循环切换钮
  if (document.getElementById('timeBanner') || document.getElementById('topbarTimeToggle')) return;
  const clockBox = dateEl?.parentElement || document.querySelector?.('.clock-box');
  if (!clockBox || typeof clockBox.appendChild !== 'function') return;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'topbarTimeToggle';
  btn.className = 'time-mini-toggle';
  btn.setAttribute('aria-label', '切换界面时段氛围（自动 / 早报 / 深夜）');
  btn.addEventListener('click', () => {
    const cur = getTimeModePref();
    const next = cur === 'auto' ? 'morning' : cur === 'morning' ? 'night' : 'auto';
    setTimeModePref(next);
  });
  if (typeof clockBox.prepend === 'function') {
    clockBox.prepend(btn);
  } else {
    clockBox.appendChild(btn);
  }
}

function bindTimeModeStorageSync() {
  if (timeStorageBound) return;
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    timeStorageBound = true;
    window.addEventListener('storage', (e) => {
      if (e.key === TIME_MODE_PREF_KEY) {
        applyGlobalTimeMode();
      }
    });
  }
}

// 模块加载时立即应用全站时段氛围，避免切换页面时闪回默认主题
if (typeof document !== 'undefined' && document.body?.classList) {
  applyGlobalTimeMode();
}

/**
 * 启动顶部实时时钟（同时驱动全站时段氛围同步与子页顶栏快捷切换钮）
 */
export function startClock(dateEl, timeEl) {
  mountTopbarTimeToggle(dateEl);
  mountCommandPalette(dateEl);
  bindTimeModeStorageSync();
  let lastModeMinuteKey = '';

  const tick = () => {
    const bj = getBeijingDate(0);
    if (dateEl) dateEl.textContent = bj.displayDate;
    if (timeEl) timeEl.textContent = bj.timeStr;

    const minuteKey = `${getTimeModePref()}:${bj.timeStr.slice(0, 5)}`;
    if (minuteKey !== lastModeMinuteKey) {
      lastModeMinuteKey = minuteKey;
      applyGlobalTimeMode();
    }
  };
  tick();
  return setInterval(tick, 1000);
}

/**
 * 生成离线/兜底用的高质感黑胶封面 SVG Data URL
 */
export function buildFallbackCover(album) {
  const accent = album.accentColor || '#6366f1';
  const safeTitle = (album.title || 'Album').replace(/[<>&"']/g, '');
  const safeArtist = (album.artist || 'Artist').replace(/[<>&"']/g, '');
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">
      <defs>
        <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#18181b"/>
          <stop offset="100%" stop-color="${accent}" stop-opacity="0.45"/>
        </linearGradient>
      </defs>
      <rect width="600" height="600" fill="url(#bg)"/>
      <circle cx="300" cy="270" r="140" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="2"/>
      <circle cx="300" cy="270" r="95" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="1.5"/>
      <circle cx="300" cy="270" r="46" fill="${accent}" fill-opacity="0.85"/>
      <circle cx="300" cy="270" r="10" fill="#09090b"/>
      <text x="48" y="490" fill="#fafafa" font-family="sans-serif" font-size="30" font-weight="700">${safeTitle.slice(0, 26)}</text>
      <text x="48" y="534" fill="#a1a1aa" font-family="monospace" font-size="20">${safeArtist.slice(0, 32)} · ${album.year || ''}</text>
    </svg>
  `.trim();
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function extractAppleAlbumId(url) {
  if (typeof url !== 'string') return '';
  const m = url.match(/music\.apple\.com\/[^/]+\/album\/(?:[^/]+\/)?(\d+)/i);
  return m ? m[1] : '';
}

function cleanAppleMusicCnUrl(url) {
  if (typeof url !== 'string' || !/^https:\/\/music\.apple\.com\/cn\//i.test(url)) return '';
  try {
    const parsed = new URL(url);
    parsed.searchParams.delete('uo');
    return parsed.toString();
  } catch (_) {
    return url;
  }
}

function normMatchText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\([^)]*(?:remaster|deluxe|edition|mix|anniversary|expanded|bonus|mono|stereo|version)[^)]*\)/gi, '')
    .replace(/\[[^\]]*(?:remaster|deluxe|edition|mix|anniversary|expanded|bonus|mono|stereo|version)[^\]]*\]/gi, '')
    .replace(/^the\s+/i, '')
    .replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
}

/**
 * 通过 iTunes Search / Lookup API 拉取专辑高清封面、国区直链与 30 秒试听链接（带 24h localStorage 缓存）
 */
export async function fetchItunesMetadata(album) {
  const cacheKey = `itunes_meta_v2_${album.id}`;
  try {
    const cached = localStorage.getItem(cacheKey);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Date.now() - parsed.ts < 24 * 3600 * 1000) {
        return parsed.data;
      }
    }
  } catch (_) {}

  const result = {
    artwork: buildFallbackCover(album),
    collectionViewUrl: '',
    appleMusicCnUrl: cleanAppleMusicCnUrl(album.appleMusicUrl),
    previews: {},
    indexedPreviews: {},
  };

  const applyTracks = (items, allowIndexedFallback) => {
    const tracks = items
      .filter((item) => item.wrapperType === 'track')
      .sort((a, b) => (a.discNumber || 1) - (b.discNumber || 1) || (a.trackNumber || 0) - (b.trackNumber || 0));

    for (const item of tracks) {
      if (item.trackName && item.previewUrl) {
        const norm = normalizeTrackName(item.trackName);
        if (norm && !result.previews[norm]) {
          result.previews[norm] = {
            previewUrl: item.previewUrl,
            trackViewUrl: item.trackViewUrl || '',
          };
        }
      }
    }

    if (
      allowIndexedFallback &&
      Array.isArray(album.tracks) &&
      album.tracks.length > 0 &&
      tracks.length === album.tracks.length
    ) {
      tracks.forEach((item, idx) => {
        if (item.previewUrl) {
          result.indexedPreviews[idx] = {
            previewUrl: item.previewUrl,
            trackViewUrl: item.trackViewUrl || '',
          };
        }
      });
    }
    return tracks.some((t) => Boolean(t.previewUrl));
  };

  try {
    const albumId = extractAppleAlbumId(album.appleMusicUrl);
    if (albumId) {
      let lookupItems = [];
      for (const countryParam of ['', '&country=hk']) {
        const res = await fetch(
          `https://itunes.apple.com/lookup?id=${encodeURIComponent(albumId)}&entity=song${countryParam}`
        );
        if (!res.ok) continue;
        const json = await res.json();
        const items = json.results || [];
        if (items.length > 0 && lookupItems.length === 0) {
          lookupItems = items;
        }
        const artItem = items.find((it) => it.artworkUrl100);
        if (artItem && result.artwork.startsWith('data:')) {
          result.artwork = artItem.artworkUrl100.replace('100x100bb', '600x600bb');
        }
        const colItem = items.find((it) => it.collectionViewUrl);
        if (colItem && !result.collectionViewUrl) {
          result.collectionViewUrl = colItem.collectionViewUrl;
        }
        if (applyTracks(items, true)) {
          break;
        }
      }
      if (lookupItems.length > 0) {
        try {
          localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data: result }));
        } catch (_) {}
        return result;
      }
    }

    // 兜底搜索路径（未预填 appleMusicUrl 或国区无版权专辑）
    const query = encodeURIComponent(album.itunesQuery || `${album.artist} ${album.title}`);
    let items = [];
    for (const countryParam of ['', '&country=hk']) {
      const res = await fetch(
        `https://itunes.apple.com/search?term=${query}&entity=song&limit=25${countryParam}`
      );
      if (!res.ok) continue;
      const json = await res.json();
      if (Array.isArray(json.results) && json.results.length > 0) {
        items = json.results;
        break;
      }
    }

    if (items.length > 0) {
      const targetArtist = normMatchText(album.artist);
      const targetTitle = normMatchText(album.title);
      const matched =
        items.find((it) => {
          const a = normMatchText(it.artistName);
          const c = normMatchText(it.collectionName);
          return (
            a &&
            c &&
            (a.includes(targetArtist) || targetArtist.includes(a)) &&
            (c.includes(targetTitle) || targetTitle.includes(c))
          );
        }) || items[0];

      if (matched.artworkUrl100) {
        result.artwork = matched.artworkUrl100.replace('100x100bb', '600x600bb');
      }
      result.collectionViewUrl = matched.collectionViewUrl || '';
      applyTracks(items, false);

      if (!result.appleMusicCnUrl && matched.collectionId) {
        try {
          const cnRes = await fetch(
            `https://itunes.apple.com/lookup?id=${encodeURIComponent(matched.collectionId)}&country=cn`
          );
          if (cnRes.ok) {
            const cnJson = await cnRes.json();
            const cnItem = (cnJson.results || []).find((it) => it.collectionViewUrl);
            if (cnItem) {
              result.appleMusicCnUrl = cleanAppleMusicCnUrl(cnItem.collectionViewUrl);
            }
          }
        } catch (_) {}
      }
    }

    try {
      localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data: result }));
    } catch (_) {}
  } catch (_) {
    // 网络不可用或被拦截时静默降级到默认封面
  }

  return result;
}

export function normalizeTrackName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, '')
    .replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
}

/**
 * 匹配曲目试听 URL
 */
export function findTrackPreview(trackTitle, previewsMap) {
  if (!previewsMap) return null;
  const target = normalizeTrackName(trackTitle);
  if (previewsMap[target]) return previewsMap[target];
  for (const [key, val] of Object.entries(previewsMap)) {
    if (key.includes(target) || target.includes(key)) {
      return val;
    }
  }
  return null;
}

const NBA_TEAM_ABBR_ALIASES = {
  GS: 'GSW',
  GSW: 'GSW',
  NY: 'NYK',
  NYK: 'NYK',
  SA: 'SAS',
  SAS: 'SAS',
  NO: 'NOP',
  NOP: 'NOP',
  UTAH: 'UTA',
  UTA: 'UTA',
  WSH: 'WAS',
  WAS: 'WAS',
};

/**
 * 归一化 NBA 球队缩写（兼容 ESPN 的 GS/NY/SA/NO/UTAH/WSH 与标准三字母缩写）
 */
export function normalizeNbaTeamAbbr(abbr) {
  const key = String(abbr || '').trim().toUpperCase();
  return NBA_TEAM_ABBR_ALIASES[key] || key;
}

export function isSameNbaTeam(abbrA, abbrB) {
  if (!abbrA || !abbrB) return false;
  return normalizeNbaTeamAbbr(abbrA) === normalizeNbaTeamAbbr(abbrB);
}

/**
 * 拉取单个 ESPN 日期（美东日历）的赛程
 */
async function fetchSingleEspnDate(yyyymmdd) {
  const proxyUrl = `${SITE_CONFIG.nba.proxyEndpoint}?date=${yyyymmdd}`;
  const directUrl = `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${yyyymmdd}`;

  for (const url of [proxyUrl, directUrl]) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) continue;
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) continue;
      const data = await res.json();
      if (data && Array.isArray(data.events)) {
        return data.events;
      }
    } catch (_) {
      // fallback to next url
    }
  }
  return null;
}

/**
 * 按上海地区（Asia/Shanghai）日历日拉取 NBA 赛程
 * 由于中美时差约 12-13 小时，上海当天的上午比赛对应美东前一日晚间，
 * 因此并行请求美东前一日与当日数据后，再按上海日期精准归类去重。
 */
export async function fetchNbaScoreboardByShanghaiOffset(offsetDays = 0) {
  const shTarget = getShanghaiDate(offsetDays);
  const shPrev = getShanghaiDate(offsetDays - 1);

  const [prevEvents, currEvents] = await Promise.all([
    fetchSingleEspnDate(shPrev.yyyymmdd),
    fetchSingleEspnDate(shTarget.yyyymmdd),
  ]);

  if (prevEvents === null && currEvents === null) {
    throw new Error('无法获取 NBA 赛程数据，请检查网络连接');
  }

  const map = new Map();
  for (const ev of [...(prevEvents || []), ...(currEvents || [])]) {
    if (!ev?.id) continue;
    const { dateStr } = formatShanghaiEventTime(ev.date);
    if (dateStr === shTarget.dateStr) {
      map.set(ev.id, ev);
    }
  }

  return {
    shanghaiDate: shTarget,
    events: Array.from(map.values()),
  };
}

export async function fetchNbaScoreboard(yyyymmdd) {
  const events = await fetchSingleEspnDate(yyyymmdd);
  if (events === null) {
    throw new Error('无法获取 NBA 赛程数据，请检查网络连接');
  }
  return { events };
}

/**
 * 拉取单场 NBA 比赛详情（含 Box Score、Linescores 与球队统计）
 */
export async function fetchNbaSummary(eventId) {
  const safeId = String(eventId || '').replace(/[^0-9]/g, '');
  if (!safeId) throw new Error('无效的比赛 ID');

  const proxyBase = SITE_CONFIG.nba.summaryProxyEndpoint || '/api/nba-summary';
  const proxyUrl = `${proxyBase}?event=${safeId}`;
  const directUrl = `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=${safeId}`;

  for (const url of [proxyUrl, directUrl]) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) continue;
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) continue;
      const data = await res.json();
      if (data && (data.boxscore || data.header)) {
        return data;
      }
    } catch (_) {
      // fallback to next url
    }
  }
  throw new Error('无法获取比赛详细技术统计');
}

/**
 * 拉取 NBA 东西部战绩榜
 */
export async function fetchNbaStandings() {
  const proxyUrl = SITE_CONFIG.nba.standingsProxyEndpoint || '/api/nba-standings';
  const directUrl = 'https://site.api.espn.com/apis/v2/sports/basketball/nba/standings';

  for (const url of [proxyUrl, directUrl]) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) continue;
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) continue;
      const data = await res.json();
      if (data && Array.isArray(data.children)) {
        return data;
      }
    } catch (_) {
      // fallback to next url
    }
  }
  throw new Error('无法获取 NBA 东西部战绩榜');
}

/**
 * 拉取「Muse 每日定刊」静态摘要（data/digest.json）
 * 返回 null 表示暂未配置或格式无效，调用方可自动降级到实时流。
 */
export async function fetchCuratedDigest(basePath = '.') {
  const SOURCE_LABELS = {
    hn: 'HN',
    github: 'GitHub',
    v2ex: 'V2EX',
    devto: 'DEV',
  };

  try {
    const url = `${basePath.replace(/\/$/, '')}/data/digest.json`;
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || !Array.isArray(data.items) || data.items.length === 0) {
      return null;
    }

    const items = data.items.map((item, idx) => {
      const source = item.source || 'hn';
      return {
        ...item,
        id: item.id || `curated-${idx}`,
        source,
        sourceLabel: item.sourceLabel || SOURCE_LABELS[source] || source.toUpperCase(),
        title: item.title || item.zhTitle || 'Untitled',
        zhTitle: item.zhTitle || item.title || 'Untitled',
        meta: item.meta || '',
        tags: Array.isArray(item.tags) ? item.tags : [],
        bullets: Array.isArray(item.bullets) ? item.bullets : [],
      };
    });

    return {
      ...data,
      items,
      mode: 'curated',
    };
  } catch (_) {
    return null;
  }
}

/**
 * 拉取「极客早报」聚合数据
 * 优先走 Cloudflare Pages Function (/api/digest)；本地开发无 Functions 时自动降级直连支持 CORS 的公开源。
 */
export async function fetchGeekDigest() {
  const proxyUrl = SITE_CONFIG.digest?.proxyEndpoint || '/api/digest';
  try {
    const res = await fetch(proxyUrl, { cache: 'no-store' });
    if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
      const data = await res.json();
      if (data && Array.isArray(data.items) && data.items.length > 0) {
        return { ...data, mode: 'proxy' };
      }
    }
  } catch (_) {
    // fallback to direct client-side fetch
  }

  const sinceDate = new Date(Date.now() - 14 * DAY_MS).toISOString().slice(0, 10);
  const [hnRes, ghRes, devRes] = await Promise.allSettled([
    fetch('https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=8').then((r) =>
      r.ok ? r.json() : Promise.reject(new Error('HN failed'))
    ),
    fetch(
      `https://api.github.com/search/repositories?q=created:>${sinceDate}&sort=stars&order=desc&per_page=8`,
      { headers: { Accept: 'application/vnd.github+json' } }
    ).then((r) => (r.ok ? r.json() : Promise.reject(new Error('GitHub failed')))),
    fetch('https://dev.to/api/articles?top=1&per_page=8').then((r) =>
      r.ok ? r.json() : Promise.reject(new Error('DEV.to failed'))
    ),
  ]);

  const buckets = { hn: [], github: [], devto: [] };

  if (hnRes.status === 'fulfilled' && Array.isArray(hnRes.value?.hits)) {
    buckets.hn = hnRes.value.hits.slice(0, 8).map((hit) => ({
      id: `hn-${hit.objectID}`,
      source: 'hn',
      sourceLabel: 'HN',
      title: hit.title || 'Untitled',
      url: hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`,
      meta: `${hit.points || 0} pts · ${hit.num_comments || 0} 评论`,
      points: hit.points || 0,
      time: hit.created_at || '',
    }));
  }

  if (ghRes.status === 'fulfilled' && Array.isArray(ghRes.value?.items)) {
    buckets.github = ghRes.value.items.slice(0, 8).map((repo) => ({
      id: `gh-${repo.id}`,
      source: 'github',
      sourceLabel: 'GitHub',
      title: `${repo.full_name}${repo.description ? ` — ${repo.description}` : ''}`,
      url: repo.html_url,
      meta: `★ ${repo.stargazers_count}${repo.language ? ` · ${repo.language}` : ''}`,
      points: repo.stargazers_count || 0,
      time: repo.created_at || '',
    }));
  }

  if (devRes.status === 'fulfilled' && Array.isArray(devRes.value)) {
    buckets.devto = devRes.value.slice(0, 8).map((art) => ({
      id: `devto-${art.id}`,
      source: 'devto',
      sourceLabel: 'DEV',
      title: art.title || 'Untitled',
      url: art.url,
      meta: `♥ ${art.public_reactions_count || 0} · ${art.reading_time_minutes || 3} min`,
      points: art.public_reactions_count || 0,
      time: art.published_at || '',
    }));
  }

  const items = [];
  const maxLen = Math.max(buckets.hn.length, buckets.github.length, buckets.devto.length);
  for (let i = 0; i < maxLen; i++) {
    if (buckets.hn[i]) items.push(buckets.hn[i]);
    if (buckets.github[i]) items.push(buckets.github[i]);
    if (buckets.devto[i]) items.push(buckets.devto[i]);
  }

  if (items.length === 0) {
    throw new Error('暂时无法拉取早报数据源，请检查网络');
  }

  return {
    items,
    counts: {
      hn: buckets.hn.length,
      github: buckets.github.length,
      v2ex: 0,
      devto: buckets.devto.length,
    },
    updatedAt: new Date().toISOString(),
    mode: 'direct',
  };
}

/**
 * 获取电影海报：优先使用 data/films.json 预置的 posterUrl，
 * 若未预填则走 /api/film-poster 边缘代理并缓存到 localStorage（7 天）。
 */
export async function fetchFilmPoster(film) {
  if (!film) return '';
  if (typeof film.posterUrl === 'string' && /^https?:\/\//i.test(film.posterUrl)) {
    return film.posterUrl;
  }

  const cacheKey = `film_poster_v1_${film.id || film.title}`;
  try {
    const cached = localStorage.getItem(cacheKey);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Date.now() - parsed.ts < 7 * DAY_MS) {
        return parsed.url || '';
      }
    }
  } catch (_) {}

  const query = film.originalTitle || film.title;
  if (!query) return '';

  const proxyBase = SITE_CONFIG.film?.posterProxyEndpoint || '/api/film-poster';
  const url = `${proxyBase}?q=${encodeURIComponent(query)}&year=${encodeURIComponent(film.year || '')}`;

  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return '';
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return '';
    const data = await res.json();
    const posterUrl = typeof data?.posterUrl === 'string' ? data.posterUrl : '';
    if (posterUrl) {
      try {
        localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), url: posterUrl }));
      } catch (_) {}
    }
    return posterUrl;
  } catch (_) {
    return '';
  }
}

// ==================== 全站个人数据 JSON 备份 / 恢复 ====================
export const PERSONAL_STORAGE_KEYS = [
  'hub_time_mode_v1',
  'dev_hub_scratchpad_v1',
  'podcast_state_v1',
  'vinyl_notes_v1',
  'vinyl_quiz_best_streak',
  'film_notes_v1',
  'film_quiz_stats_v1',
  'digest_read_v1',
  'qotd_bookmarks_v1',
  'qotd_bugs_solved_v1',
  'nba_fav_team',
  'nba_spoiler_free',
  'nba_refresh_sec',
  'nba_alerts_enabled',
  'tools_wide_mode',
];

const JSON_STORAGE_KEYS = new Set([
  'podcast_state_v1',
  'vinyl_notes_v1',
  'film_notes_v1',
  'film_quiz_stats_v1',
  'digest_read_v1',
  'qotd_bookmarks_v1',
  'qotd_bugs_solved_v1',
]);

const KEY_LABELS = {
  hub_time_mode_v1: '界面时段氛围',
  dev_hub_scratchpad_v1: '本地草稿便签',
  podcast_state_v1: '一听（想听/已听/随记）',
  vinyl_notes_v1: '一碟（已听/评分/短评）',
  vinyl_quiz_best_streak: '一碟猜碟最高连胜',
  film_notes_v1: '一影（已看/评分/短评）',
  film_quiz_stats_v1: '一影色盘猜片战绩',
  digest_read_v1: '早报已读记录',
  qotd_bookmarks_v1: '一技收藏',
  qotd_bugs_solved_v1: '安全找茬攻破进度',
  nba_fav_team: 'NBA 主队偏好',
  nba_spoiler_free: 'NBA 防剧透设置',
  nba_refresh_sec: 'NBA 自动刷新频率',
  nba_alerts_enabled: 'NBA 提醒开关',
  tools_wide_mode: '工具箱宽屏偏好',
};

const SITE_ROOT_URL = new URL('../', import.meta.url);

function siteUrl(relPath) {
  return new URL(String(relPath || '').replace(/^\//, ''), SITE_ROOT_URL).href;
}

let hubToastTimer = null;
export function showHubToast(message, duration = 2600) {
  if (typeof document === 'undefined' || !document.body) return;
  let el = document.getElementById('hubToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'hubToast';
    el.className = 'hub-toast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
  }
  el.textContent = String(message ?? '');
  el.classList.add('show');
  clearTimeout(hubToastTimer);
  hubToastTimer = setTimeout(() => {
    el.classList.remove('show');
  }, duration);
}

export function buildPersonalBackupPayload() {
  const data = {};
  for (const key of PERSONAL_STORAGE_KEYS) {
    let raw = null;
    try {
      raw = localStorage.getItem(key);
    } catch (_) {
      raw = null;
    }
    if (raw === null) continue;
    if (JSON_STORAGE_KEYS.has(key)) {
      try {
        data[key] = JSON.parse(raw);
      } catch (_) {
        data[key] = raw;
      }
    } else {
      data[key] = raw;
    }
  }
  return {
    app: 'DEV // HUB',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    data,
  };
}

export function exportPersonalBackup() {
  const payload = buildPersonalBackupPayload();
  const keyCount = Object.keys(payload.data).length;
  const { yyyymmdd } = getShanghaiDate(0);
  const filename = `dev-hub-backup-${yyyymmdd}.json`;

  if (typeof document !== 'undefined' && typeof Blob !== 'undefined') {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return { keyCount, filename };
}

export function importPersonalBackup(rawText) {
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (_) {
    throw new Error('备份文件不是有效的 JSON');
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
    throw new Error('备份文件格式不合法（缺少 data 对象）');
  }

  const allowed = new Set(PERSONAL_STORAGE_KEYS);
  const importedKeys = [];

  for (const [key, value] of Object.entries(parsed.data)) {
    if (!allowed.has(key) || value === undefined || value === null) continue;
    if (JSON_STORAGE_KEYS.has(key)) {
      const serialized = typeof value === 'string' ? value : JSON.stringify(value);
      // Verify valid JSON for JSON keys
      JSON.parse(serialized);
      localStorage.setItem(key, serialized);
    } else {
      localStorage.setItem(key, String(value));
    }
    importedKeys.push(key);
  }

  if (importedKeys.length === 0) {
    throw new Error('备份文件中未找到可识别的 DEV // HUB 数据键');
  }

  applyGlobalTimeMode();
  return { importedKeys };
}

export function triggerPersonalBackupImport({ onImported } = {}) {
  if (typeof document === 'undefined' || !document.body) return;
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/json,.json';
  input.style.display = 'none';
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    document.body.removeChild(input);
    if (!file) return;
    try {
      const text = await file.text();
      const preview = JSON.parse(text);
      if (!preview || typeof preview.data !== 'object' || !preview.data || Array.isArray(preview.data)) {
        throw new Error('备份文件格式不合法（缺少 data 对象）');
      }
      const matched = Object.keys(preview.data).filter((k) => PERSONAL_STORAGE_KEYS.includes(k));
      if (matched.length === 0) {
        throw new Error('未识别到可恢复的数据项');
      }
      const summary = matched.slice(0, 6).map((k) => KEY_LABELS[k] || k).join('、');
      const ok = window.confirm(
        `确认从「${file.name}」恢复 ${matched.length} 项本机数据吗？\n\n包含：${summary}${matched.length > 6 ? ' 等' : ''}\n\n同名模块数据将被覆盖。`
      );
      if (!ok) return;
      const result = importPersonalBackup(text);
      if (typeof onImported === 'function') {
        onImported(result);
      } else {
        showHubToast(`✓ 已恢复 ${result.importedKeys.length} 项本机数据，即将刷新...`, 2000);
        setTimeout(() => window.location.reload(), 900);
      }
    } catch (err) {
      showHubToast(`✕ 导入失败：${err.message}`, 3600);
    }
  });
  document.body.appendChild(input);
  input.click();
}

// ==================== 全站 Cmd/Ctrl + K 命令面板 ====================
let cmdkLoadedPromise = null;
let cmdkCatalog = { albums: [], films: [], tips: [], questions: [], bugs: [] };
let cmdkOpen = false;
let cmdkActiveIdx = 0;
let cmdkItems = [];
let cmdkKeyBound = false;

function loadCmdkCatalog() {
  if (cmdkLoadedPromise) return cmdkLoadedPromise;
  cmdkLoadedPromise = Promise.allSettled([
    fetch(siteUrl('data/albums.json')).then((r) => (r.ok ? r.json() : [])),
    fetch(siteUrl('data/films.json')).then((r) => (r.ok ? r.json() : [])),
    fetch(siteUrl('data/daily-bits.json')).then((r) => (r.ok ? r.json() : {})),
  ]).then(([albRes, filmRes, bitsRes]) => {
    cmdkCatalog = {
      albums: albRes.status === 'fulfilled' && Array.isArray(albRes.value) ? albRes.value : [],
      films: filmRes.status === 'fulfilled' && Array.isArray(filmRes.value) ? filmRes.value : [],
      tips: bitsRes.status === 'fulfilled' && Array.isArray(bitsRes.value?.tips) ? bitsRes.value.tips : [],
      questions: bitsRes.status === 'fulfilled' && Array.isArray(bitsRes.value?.questions) ? bitsRes.value.questions : [],
      bugs: bitsRes.status === 'fulfilled' && Array.isArray(bitsRes.value?.bugs) ? bitsRes.value.bugs : [],
    };
    return cmdkCatalog;
  });
  return cmdkLoadedPromise;
}

function getBaseCommands() {
  return [
    { group: '导航直达', icon: '⌂', title: '工作台首页', sub: '/', hint: 'Home', run: () => { window.location.href = siteUrl('index.html'); } },
    { group: '导航直达', icon: '⌘', title: '工具箱 (IT-Tools)', sub: '/tools/', hint: '1', run: () => { window.location.href = siteUrl('tools/'); } },
    { group: '导航直达', icon: '💿', title: '今日一碟 (Daily Vinyl)', sub: '/vinyl/', hint: '2', run: () => { window.location.href = siteUrl('vinyl/'); } },
    { group: '导航直达', icon: '🎞', title: '今日一影 (Daily Film)', sub: '/film/', hint: '3', run: () => { window.location.href = siteUrl('film/'); } },
    { group: '导航直达', icon: '📰', title: '极客早报 (Geek Digest)', sub: '/digest/', hint: '4', run: () => { window.location.href = siteUrl('digest/'); } },
    { group: '导航直达', icon: '🏀', title: 'NBA 赛程与战绩', sub: '/nba/', hint: '5', run: () => { window.location.href = siteUrl('nba/'); } },
    { group: '导航直达', icon: '✦', title: 'Hana 创作空间', sub: '/hana/', hint: '6', run: () => { window.location.href = siteUrl('hana/'); } },
    { group: '导航直达', icon: '⚡', title: '今日一技 / 一问 / 安全找茬', sub: '/qotd/', hint: '7', run: () => { window.location.href = siteUrl('qotd/'); } },
    { group: '导航直达', icon: '🎧', title: '今日一听 (播客主题索引)', sub: '/podcast/', hint: '8', run: () => { window.location.href = siteUrl('podcast/'); } },
    { group: '一听快捷视图', icon: '🕰', title: '历史朝代轴', sub: '/podcast/?view=timeline', hint: 'Podcast', run: () => { window.location.href = siteUrl('podcast/?view=timeline'); } },
    { group: '一听快捷视图', icon: '👤', title: '嘉宾索引', sub: '/podcast/?view=guests', hint: 'Podcast', run: () => { window.location.href = siteUrl('podcast/?view=guests'); } },
    { group: '快捷操作', icon: '◐', title: '界面氛围：自动（按上海时间）', sub: '早报 06-12 / 专注 12-21 / 深夜 21-06', hint: 'Theme', run: () => { setTimeModePref('auto'); showHubToast('✓ 已切换为自动时段氛围'); } },
    { group: '快捷操作', icon: '☀', title: '界面氛围：早报模式', sub: '清爽青蓝主题', hint: 'Theme', run: () => { setTimeModePref('morning'); showHubToast('✓ 已锁定为早报模式'); } },
    { group: '快捷操作', icon: '📻', title: '界面氛围：深夜电台', sub: '暖琥珀深夜主题', hint: 'Theme', run: () => { setTimeModePref('night'); showHubToast('✓ 已锁定为深夜电台'); } },
    { group: '快捷操作', icon: '⬇', title: '导出全站本机数据备份 (JSON)', sub: '备份想听/已听/打卡/收藏/便签', hint: 'Backup', run: () => {
      const { keyCount, filename } = exportPersonalBackup();
      showHubToast(keyCount > 0 ? `✓ 已导出 ${keyCount} 项数据：${filename}` : `已导出空备份：${filename}`);
    } },
    { group: '快捷操作', icon: '⬆', title: '导入全站本机数据备份 (JSON)', sub: '从备份文件恢复本机记录', hint: 'Restore', run: () => { triggerPersonalBackupImport(); } },
  ];
}

function buildCmdkItems(rawQuery) {
  const q = rawQuery.trim();
  const ql = q.toLowerCase();
  const results = [];

  if (q) {
    results.push({
      group: '跨库搜索',
      icon: '🔍',
      title: `在「一听」播客库中检索「${q}」`,
      sub: `跳转至 /podcast/?q=${q}`,
      hint: 'Enter',
      run: () => {
        window.location.href = siteUrl(`podcast/?q=${encodeURIComponent(q)}`);
      },
    });
  }

  const base = getBaseCommands();
  const matchedBase = q
    ? base.filter((c) => `${c.group} ${c.title} ${c.sub}`.toLowerCase().includes(ql))
    : base;
  results.push(...matchedBase);

  if (q) {
    const albumHits = cmdkCatalog.albums
      .filter((a) => `${a.title} ${a.artist} ${a.genre} ${a.year}`.toLowerCase().includes(ql))
      .slice(0, 6)
      .map((a) => ({
        group: '一碟 · 唱片',
        icon: '💿',
        title: a.title,
        sub: `${a.artist} · ${a.year} · ${a.genre}`,
        hint: 'Vinyl',
        run: () => {
          window.location.href = siteUrl(`vinyl/?album=${encodeURIComponent(a.id)}`);
        },
      }));
    results.push(...albumHits);

    const filmHits = cmdkCatalog.films
      .filter((f) => `${f.title} ${f.originalTitle} ${f.director} ${f.genre} ${f.year}`.toLowerCase().includes(ql))
      .slice(0, 6)
      .map((f) => ({
        group: '一影 · 电影',
        icon: '🎞',
        title: f.title,
        sub: `${f.director} · ${f.year} · ${f.genre}`,
        hint: 'Film',
        run: () => {
          window.location.href = siteUrl(`film/?film=${encodeURIComponent(f.id)}`);
        },
      }));
    results.push(...filmHits);

    const bitHits = [];
    for (const t of cmdkCatalog.tips) {
      if (`${t.title} ${t.subtitle} ${t.category} ${t.snippet}`.toLowerCase().includes(ql)) {
        bitHits.push({
          group: '一技 · 题库',
          icon: '⚡',
          title: t.title,
          sub: `${t.category} · ${t.subtitle || ''}`,
          hint: 'Tip',
          run: () => { window.location.href = siteUrl('qotd/#tips'); },
        });
      }
      if (bitHits.length >= 6) break;
    }
    if (bitHits.length < 6) {
      for (const item of cmdkCatalog.questions) {
        if (`${item.question} ${item.category}`.toLowerCase().includes(ql)) {
          bitHits.push({
            group: '一技 · 题库',
            icon: '🧠',
            title: item.question,
            sub: item.category,
            hint: 'Q&A',
            run: () => { window.location.href = siteUrl('qotd/#questions'); },
          });
        }
        if (bitHits.length >= 6) break;
      }
    }
    if (bitHits.length < 6) {
      for (const b of cmdkCatalog.bugs) {
        if (`${b.title} ${b.lang} ${b.category} ${b.cwe}`.toLowerCase().includes(ql)) {
          bitHits.push({
            group: '一技 · 题库',
            icon: '🐞',
            title: b.title,
            sub: `${b.lang} · ${b.category}`,
            hint: 'Bug',
            run: () => { window.location.href = siteUrl('qotd/#bugs'); },
          });
        }
        if (bitHits.length >= 6) break;
      }
    }
    results.push(...bitHits);
  }

  return results;
}

function renderCmdkList() {
  const input = document.getElementById('cmdkInput');
  const listEl = document.getElementById('cmdkList');
  if (!input || !listEl) return;

  cmdkItems = buildCmdkItems(input.value);
  if (cmdkActiveIdx >= cmdkItems.length) cmdkActiveIdx = 0;
  if (cmdkActiveIdx < 0) cmdkActiveIdx = Math.max(0, cmdkItems.length - 1);

  if (cmdkItems.length === 0) {
    listEl.innerHTML = `<div class="cmdk-empty">没有匹配的页面或条目</div>`;
    return;
  }

  let html = '';
  let lastGroup = '';
  cmdkItems.forEach((item, idx) => {
    if (item.group !== lastGroup) {
      lastGroup = item.group;
      html += `<div class="cmdk-group-label">${escapeHtml(item.group)}</div>`;
    }
    html += `
      <button type="button" class="cmdk-item ${idx === cmdkActiveIdx ? 'active' : ''}" data-cmdk-idx="${idx}">
        <span class="cmdk-item-main">
          <span class="cmdk-item-icon">${escapeHtml(item.icon)}</span>
          <span class="cmdk-item-text">
            <span class="cmdk-item-title" style="display:block;">${escapeHtml(item.title)}</span>
            ${item.sub ? `<span class="cmdk-item-sub" style="display:block;">${escapeHtml(item.sub)}</span>` : ''}
          </span>
        </span>
        ${item.hint ? `<span class="cmdk-item-hint">${escapeHtml(item.hint)}</span>` : ''}
      </button>
    `;
  });
  listEl.innerHTML = html;

  const activeEl = listEl.querySelector('.cmdk-item.active');
  activeEl?.scrollIntoView?.({ block: 'nearest' });
}

function openCmdk() {
  const backdrop = document.getElementById('cmdkBackdrop');
  const input = document.getElementById('cmdkInput');
  if (!backdrop || !input) return;
  cmdkOpen = true;
  cmdkActiveIdx = 0;
  input.value = '';
  backdrop.classList.add('open');
  renderCmdkList();
  requestAnimationFrame(() => input.focus());

  loadCmdkCatalog().then(() => {
    if (cmdkOpen) renderCmdkList();
  });
}

function closeCmdk() {
  const backdrop = document.getElementById('cmdkBackdrop');
  if (!backdrop) return;
  cmdkOpen = false;
  backdrop.classList.remove('open');
}

function runCmdkItem(idx) {
  const item = cmdkItems[idx];
  if (!item) return;
  closeCmdk();
  item.run();
}

function mountCommandPalette(dateEl) {
  if (typeof document === 'undefined' || !document.body) return;

  const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent || '');
  const shortLabel = isMac ? '⌘K' : 'Ctrl K';

  // Mount trigger button in .clock-box
  if (!document.getElementById('cmdkTriggerBtn')) {
    const clockBox = dateEl?.parentElement || document.querySelector?.('.clock-box');
    if (clockBox) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'cmdkTriggerBtn';
      btn.className = 'cmdk-trigger-btn';
      btn.textContent = shortLabel;
      btn.title = `快捷命令面板 (${shortLabel})`;
      btn.setAttribute('aria-label', '打开快捷命令面板');
      btn.addEventListener('click', openCmdk);
      if (typeof clockBox.prepend === 'function') {
        clockBox.prepend(btn);
      } else {
        clockBox.appendChild(btn);
      }
    }
  }

  if (!document.getElementById('cmdkBackdrop')) {
    const backdrop = document.createElement('div');
    backdrop.id = 'cmdkBackdrop';
    backdrop.className = 'cmdk-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', '快捷命令面板');
    backdrop.innerHTML = `
      <div class="cmdk-dialog">
        <div class="cmdk-input-wrap">
          <span class="cmdk-input-icon" aria-hidden="true">⌕</span>
          <input
            type="search"
            class="cmdk-input"
            id="cmdkInput"
            placeholder="跳页面、搜唱片/电影/播客/一技，或执行备份与切换主题..."
            autocomplete="off"
          />
          <span class="kbd">Esc</span>
        </div>
        <div class="cmdk-list" id="cmdkList"></div>
        <div class="cmdk-footer">
          <span>↑↓ 选择 · Enter 执行 · ${escapeHtml(shortLabel)} 随时唤起</span>
          <span>DEV // HUB Command</span>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeCmdk();
    });

    const input = document.getElementById('cmdkInput');
    input.addEventListener('input', () => {
      cmdkActiveIdx = 0;
      renderCmdkList();
    });

    const listEl = document.getElementById('cmdkList');
    listEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cmdk-idx]');
      if (!btn) return;
      runCmdkItem(Number(btn.dataset.cmdkIdx));
    });
    listEl.addEventListener('mousemove', (e) => {
      const btn = e.target.closest('[data-cmdk-idx]');
      if (!btn) return;
      const idx = Number(btn.dataset.cmdkIdx);
      if (idx !== cmdkActiveIdx) {
        cmdkActiveIdx = idx;
        listEl.querySelectorAll('.cmdk-item').forEach((el, i) => el.classList.toggle('active', i === cmdkActiveIdx));
      }
    });
  }

  if (!cmdkKeyBound) {
    cmdkKeyBound = true;
    document.addEventListener(
      'keydown',
      (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
          e.preventDefault();
          e.stopPropagation();
          if (cmdkOpen) closeCmdk();
          else openCmdk();
          return;
        }
        if (!cmdkOpen) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closeCmdk();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          if (cmdkItems.length > 0) {
            cmdkActiveIdx = (cmdkActiveIdx + 1) % cmdkItems.length;
            renderCmdkList();
          }
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          if (cmdkItems.length > 0) {
            cmdkActiveIdx = (cmdkActiveIdx - 1 + cmdkItems.length) % cmdkItems.length;
            renderCmdkList();
          }
        } else if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          runCmdkItem(cmdkActiveIdx);
        }
      },
      true
    );
  }
}
