import { SITE_CONFIG } from '../config.js';
import {
  escapeHtml,
  fetchNbaScoreboardByShanghaiOffset,
  fetchNbaStandings,
  fetchNbaSummary,
  formatShanghaiEventTime,
  getShanghaiDate,
  isSameNbaTeam,
  startClock,
} from './common.js';

startClock(
  document.getElementById('clockDate'),
  document.getElementById('clockTime')
);

const gamesGrid = document.getElementById('gamesGrid');
const standingsGrid = document.getElementById('standingsGrid');
const dateTabs = document.getElementById('dateTabs');
const boardSubtitle = document.getElementById('boardSubtitle');
const favTeamSelect = document.getElementById('favTeamSelect');
const autoRefreshSelect = document.getElementById('autoRefreshSelect');
const btnAlerts = document.getElementById('btnAlerts');
const alertToast = document.getElementById('alertToast');
const btnSpoiler = document.getElementById('btnSpoiler');

const boxscoreDrawer = document.getElementById('boxscoreDrawer');
const drawerTitle = document.getElementById('drawerTitle');
const drawerMeta = document.getElementById('drawerMeta');
const drawerBody = document.getElementById('drawerBody');
const btnRefreshDrawer = document.getElementById('btnRefreshDrawer');
const btnCloseDrawer = document.getElementById('btnCloseDrawer');

const PRE_GAME_WAKE_LEAD_MS = 5 * 60 * 1000;
const PRE_GAME_POLL_MAX_AFTER_MS = 2 * 60 * 60 * 1000;
const MAX_WAKE_WAIT_MS = 12 * 60 * 60 * 1000;
const ALERTS_STORAGE_KEY = 'nba_alerts_enabled';
const ALERTS_SENT_KEY = 'nba_alerts_sent_v1';

let currentView = 'games'; // 'games' | 'standings'
let currentOffset = 0;
let spoilerFree = localStorage.getItem('nba_spoiler_free') === '1';
let alertsEnabled =
  localStorage.getItem(ALERTS_STORAGE_KEY) === '1' &&
  typeof Notification !== 'undefined' &&
  Notification.permission === 'granted';
let favTeam = localStorage.getItem('nba_fav_team') ?? SITE_CONFIG.nba.defaultFavoriteTeam;
let refreshIntervalSec = Number(localStorage.getItem('nba_refresh_sec') ?? '15');
if (!Number.isFinite(refreshIntervalSec) || refreshIntervalSec < 0) {
  refreshIntervalSec = 15;
}
let cachedEvents = [];
let cachedStandings = null;
let lastUpdatedStr = '';
let refreshTimer = null;
let gamesWakeTimer = null;
let isFetching = false;
let gamesRequestId = 0;
let standingsRequestId = 0;
let toastTimer = null;

let activeDrawerEventId = null;
let drawerGameState = null; // 'pre' | 'in' | 'post' | null
let drawerGameTipoffMs = null;
let drawerRevealed = false;
let drawerConfirmedSpoiler = false;
let drawerActiveTeamIdx = 0;
let drawerActiveTeamKey = null;
let drawerPlayFilter = 'auto'; // 'auto' | 'clutch' | 'recent'
let drawerLastUpdatedStr = '';
let drawerRefreshTimer = null;
let drawerWakeTimer = null;
let isDrawerFetching = false;
let drawerSessionId = 0;

function loadSentAlerts() {
  try {
    return new Set(JSON.parse(sessionStorage.getItem(ALERTS_SENT_KEY) || '[]'));
  } catch (_) {
    return new Set();
  }
}

function saveSentAlerts(set) {
  try {
    sessionStorage.setItem(ALERTS_SENT_KEY, JSON.stringify(Array.from(set).slice(-80)));
  } catch (_) {}
}

const sentAlerts = loadSentAlerts();

favTeamSelect.value = favTeam;
autoRefreshSelect.value = String(refreshIntervalSec);
updateSpoilerBtn();
updateAlertsBtn();

function showAlertToast(msg, duration = 3800) {
  if (!alertToast) return;
  alertToast.textContent = msg;
  alertToast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    alertToast.classList.remove('show');
  }, duration);
}

function updateAlertsBtn() {
  if (!btnAlerts) return;
  btnAlerts.textContent = alertsEnabled ? '🔔 提醒：开' : '🔔 提醒：关';
  btnAlerts.classList.toggle('btn-primary', alertsEnabled);
}

function parseClockSeconds(clockValue, displayClock = '') {
  if (typeof clockValue === 'number' && Number.isFinite(clockValue) && clockValue >= 0) {
    return clockValue;
  }
  const str = String(displayClock || clockValue || '').trim();
  if (!str) return Infinity;
  if (str.includes(':')) {
    const [m, s] = str.split(':');
    const mins = Number(m);
    const secs = Number(s);
    if (Number.isFinite(mins) && Number.isFinite(secs)) return mins * 60 + secs;
  }
  const plain = Number(str);
  return Number.isFinite(plain) ? plain : Infinity;
}

function isCrunchTimeGame(ev) {
  if (ev?.status?.type?.state !== 'in') return false;
  const period = Number(ev.status?.period || 0);
  if (period < 4) return false;
  const clockSec = parseClockSeconds(ev.status?.clock, ev.status?.displayClock);
  if (clockSec > 120) return false;
  const comps = ev.competitions?.[0]?.competitors || [];
  if (comps.length < 2) return false;
  const s0 = Number(comps[0]?.score ?? 0);
  const s1 = Number(comps[1]?.score ?? 0);
  return Math.abs(s0 - s1) <= 5;
}

function fireDesktopAlert(key, title, body, eventMeta = null) {
  if (!alertsEnabled || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  if (sentAlerts.has(key)) return;
  sentAlerts.add(key);
  saveSentAlerts(sentAlerts);
  try {
    const n = new Notification(title, {
      body,
      icon: '../assets/icon.svg',
      tag: key,
    });
    n.onclick = () => {
      try {
        window.focus();
      } catch (_) {}
      if (eventMeta?.id) {
        openBoxScoreDrawer(eventMeta.id, eventMeta.matchup, eventMeta.state);
      }
      n.close();
    };
  } catch (_) {}
}

function checkGameAlerts(events) {
  if (!alertsEnabled || !Array.isArray(events) || !events.length) return;
  const now = Date.now();

  for (const ev of events) {
    const comp = ev.competitions?.[0];
    const away = comp?.competitors?.find((c) => c.homeAway === 'away');
    const home = comp?.competitors?.find((c) => c.homeAway === 'home');
    const awayAbbr = away?.team?.abbreviation || 'AWY';
    const homeAbbr = home?.team?.abbreviation || 'HME';
    const matchup = `${awayAbbr} @ ${homeAbbr}`;
    const state = ev.status?.type?.state;
    const fav = isFavGame(ev);

    // 1. 主队开赛前 5 分钟提醒
    if (fav && state === 'pre' && ev.date) {
      const tipoffMs = new Date(ev.date).getTime();
      const diff = tipoffMs - now;
      if (Number.isFinite(diff) && diff >= -60 * 1000 && diff <= PRE_GAME_WAKE_LEAD_MS) {
        const tipoff = formatShanghaiEventTime(ev.date);
        fireDesktopAlert(
          `tipoff:${ev.id}`,
          `🏀 主队即将开赛 · ${matchup}`,
          `预计 ${tipoff.hm}（上海时间）跳球，点击查看站内统计`,
          { id: ev.id, matchup, state }
        );
      }
    }

    // 2. 末节/加时决胜时刻（≤ 2 分钟且分差 ≤ 5 分）提醒
    if (isCrunchTimeGame(ev)) {
      const detail = ev.status?.type?.shortDetail || `Q${ev.status?.period}`;
      const scoreText = spoilerFree
        ? '末节决胜时刻（分差 ≤ 5 分），点击查看站内统计'
        : `${awayAbbr} ${away?.score ?? 0} : ${home?.score ?? 0} ${homeAbbr} · ${detail}`;
      fireDesktopAlert(
        `crunch:${ev.id}:p${ev.status?.period || 4}`,
        `${fav ? '★ 主队' : '🔥 '}决胜时刻 · ${matchup}`,
        scoreText,
        { id: ev.id, matchup, state }
      );
    }
  }
}

function updateSpoilerBtn() {
  btnSpoiler.textContent = spoilerFree ? '🙈 防剧透：开' : '👀 防剧透：关';
  btnSpoiler.classList.toggle('btn-primary', spoilerFree);
}

function isFavGame(ev) {
  if (!favTeam) return false;
  return (ev.competitions?.[0]?.competitors || []).some((c) => isSameNbaTeam(c.team?.abbreviation, favTeam));
}

function hasLiveGame(events) {
  return events.some((ev) => ev.status?.type?.state === 'in');
}

function isNearOrPastTipoff(tipoffMs = drawerGameTipoffMs) {
  if (!Number.isFinite(tipoffMs)) return false;
  const now = Date.now();
  return now >= tipoffMs - PRE_GAME_WAKE_LEAD_MS && now <= tipoffMs + PRE_GAME_POLL_MAX_AFTER_MS;
}

function isGameImminent(ev) {
  if (ev?.status?.type?.state !== 'pre' || !ev?.date) return false;
  return isNearOrPastTipoff(new Date(ev.date).getTime());
}

function hasUpcomingGame(events) {
  return events.some((ev) => ev.status?.type?.state === 'pre');
}

function renderGames() {
  const sh = getShanghaiDate(currentOffset);
  const liveNow = hasLiveGame(cachedEvents);
  const imminentNow = currentOffset === 0 && cachedEvents.some(isGameImminent);
  const upcomingNow = currentOffset === 0 && hasUpcomingGame(cachedEvents);
  const autoTag =
    refreshIntervalSec > 0
      ? liveNow
        ? ` · 自动刷新 ${refreshIntervalSec}s`
        : imminentNow
        ? ` · 等待开赛 · 自动刷新 ${refreshIntervalSec}s`
        : upcomingNow
        ? ` · 自动刷新待机（开赛前生效）`
        : ''
      : '';
  const updatedTag = lastUpdatedStr ? ` · 更新于 ${lastUpdatedStr}` : '';

  if (!cachedEvents.length) {
    boardSubtitle.textContent = `${sh.displayDate} (上海时间) · 共 0 场比赛${updatedTag}`;
    gamesGrid.innerHTML = `
      <div class="card empty-state">
        <div style="font-size:28px;margin-bottom:10px;">🏀</div>
        <div style="font-size:15px;margin-bottom:6px;">${sh.displayDate}（上海时间）暂无 NBA 赛程</div>
        <div style="font-size:12.5px;color:var(--text-muted);">可以切换「昨日赛果」或「明日预告」查看</div>
      </div>
    `;
    return;
  }

  const sorted = [...cachedEvents].sort((a, b) => {
    const aFav = isFavGame(a) ? 1 : 0;
    const bFav = isFavGame(b) ? 1 : 0;
    if (aFav !== bFav) return bFav - aFav;
    const aLive = a.status?.type?.state === 'in' ? 1 : 0;
    const bLive = b.status?.type?.state === 'in' ? 1 : 0;
    if (aLive !== bLive) return bLive - aLive;
    return new Date(a.date).getTime() - new Date(b.date).getTime();
  });

  boardSubtitle.textContent = `${sh.displayDate} (上海时间) · 共 ${sorted.length} 场比赛${favTeam ? ` · 主队 ${favTeam} 置顶` : ''}${autoTag}${updatedTag}`;

  gamesGrid.innerHTML = sorted
    .map((ev) => {
      const comp = ev.competitions?.[0];
      const away = comp?.competitors?.find((c) => c.homeAway === 'away');
      const home = comp?.competitors?.find((c) => c.homeAway === 'home');
      const state = ev.status?.type?.state;
      const fav = isFavGame(ev);

      const awayScore = Number(away?.score ?? 0);
      const homeScore = Number(home?.score ?? 0);
      const awayClass = state === 'post' && !spoilerFree ? (awayScore >= homeScore ? 'winner' : 'loser') : '';
      const homeClass = state === 'post' && !spoilerFree ? (homeScore >= awayScore ? 'winner' : 'loser') : '';

      const tipoff = formatShanghaiEventTime(ev.date);
      const statusHtml =
        state === 'in'
          ? `<span class="live-badge">● LIVE · ${escapeHtml(ev.status?.type?.shortDetail || '')}</span>`
          : state === 'post'
          ? `<span>FINAL · 已结束</span>`
          : `<span>${tipoff.mdhm} 上海时间</span>`;

      const ytQuery = encodeURIComponent(
        `NBA Highlights ${away?.team?.displayName || away?.team?.abbreviation} vs ${home?.team?.displayName || home?.team?.abbreviation} ${sh.dateStr}`
      );
      const espnBox = ev.links?.find((l) => l.rel?.includes('boxscore'))?.href || ev.links?.[0]?.href || '';

      const leaders = (comp?.competitors || [])
        .map((c) => {
          const ptsLeader = c.leaders?.find((l) => l.name === 'points')?.leaders?.[0];
          if (!ptsLeader) return '';
          return `${escapeHtml(c.team?.abbreviation)}: ${escapeHtml(ptsLeader.athlete?.shortName || '')} ${escapeHtml(ptsLeader.displayValue)}分`;
        })
        .filter(Boolean)
        .join(' · ');

      return `
        <article class="card game-card ${fav ? 'fav-game' : ''}">
          <div class="game-top">
            <span>${fav ? '★ 主队焦点' : escapeHtml(comp?.venue?.fullName || 'NBA')}</span>
            ${statusHtml}
          </div>

          <div>
            ${renderTeamRow(away, state, awayClass)}
            ${renderTeamRow(home, state, homeClass)}
          </div>

          ${
            leaders && !spoilerFree
              ? `<div class="game-leader">得分领跑：${leaders}</div>`
              : ''
          }

          <div class="game-actions">
            <button class="btn btn-sm btn-primary btn-open-box" data-event-id="${escapeHtml(ev.id)}" data-state="${escapeHtml(state)}" data-matchup="${escapeHtml(away?.team?.abbreviation || 'AWY')} @ ${escapeHtml(home?.team?.abbreviation || 'HME')}">📊 站内统计</button>
            <a class="btn btn-sm" href="https://www.youtube.com/results?search_query=${ytQuery}" target="_blank" rel="noopener noreferrer">▶ YouTube 集锦</a>
            ${
              espnBox
                ? `<a class="btn btn-sm" href="${escapeHtml(espnBox)}" target="_blank" rel="noopener noreferrer">ESPN ↗</a>`
                : ''
            }
          </div>
        </article>
      `;
    })
    .join('');

  gamesGrid.querySelectorAll('.btn-open-box').forEach((btn) => {
    btn.addEventListener('click', () => {
      openBoxScoreDrawer(btn.dataset.eventId, btn.dataset.matchup, btn.dataset.state);
    });
  });
}

function renderTeamRow(competitor, state, scoreClass) {
  if (!competitor) return '';
  const team = competitor.team || {};
  const record = competitor.records?.[0]?.summary || '';
  const scoreDisplay = state === 'pre' ? '—' : competitor.score ?? '0';
  const blurClass = spoilerFree && state !== 'pre' ? 'spoiler-hidden' : '';

  return `
    <div class="team-row">
      <div class="team-info">
        ${team.logo ? `<img class="team-logo" src="${escapeHtml(team.logo)}" alt="${escapeHtml(team.abbreviation)}" loading="lazy" />` : ''}
        <div>
          <span class="team-name">${escapeHtml(team.shortDisplayName || team.abbreviation || 'TBD')}</span>
          ${record ? `<span class="team-record">${escapeHtml(record)}</span>` : ''}
        </div>
      </div>
      <div class="team-score ${scoreClass} ${blurClass}">${escapeHtml(scoreDisplay)}</div>
    </div>
  `;
}

// ==================== 东西部战绩榜 ====================
function getEntryStat(entry, name) {
  const s = (entry.stats || []).find((item) => item.name === name);
  return s ? { value: s.value, display: s.displayValue ?? String(s.value ?? '-') } : { value: 0, display: '-' };
}

function renderStandings() {
  if (!cachedStandings?.children?.length) {
    standingsGrid.innerHTML = `<div class="card empty-state">暂无战绩榜数据</div>`;
    return;
  }

  boardSubtitle.textContent = `NBA 东西部实时战绩榜 · 绿标 1-6 季后赛直通 · 黄标 7-10 附加赛`;

  standingsGrid.innerHTML = cachedStandings.children
    .map((conf) => {
      const confName = conf.name === 'Eastern Conference' ? '东部联盟 · Eastern' : conf.name === 'Western Conference' ? '西部联盟 · Western' : conf.name;
      const entries = [...(conf.standings?.entries || [])].sort(
        (a, b) => Number(getEntryStat(a, 'playoffSeed').value || 99) - Number(getEntryStat(b, 'playoffSeed').value || 99)
      );

      const rowsHtml = entries
        .map((entry, idx) => {
          const team = entry.team || {};
          const seed = Number(getEntryStat(entry, 'playoffSeed').value || idx + 1);
          const wins = getEntryStat(entry, 'wins').display;
          const losses = getEntryStat(entry, 'losses').display;
          const pct = getEntryStat(entry, 'winPercent').display;
          const gb = getEntryStat(entry, 'gamesBehind').display;
          const diff = getEntryStat(entry, 'differential').display;
          const isFav = Boolean(favTeam && isSameNbaTeam(team.abbreviation, favTeam));
          const seedClass = seed <= 6 ? 'seed-playoff' : seed <= 10 ? 'seed-playin' : '';

          return `
            <tr class="${seedClass} ${isFav ? 'fav-row' : ''}">
              <td>${seed}</td>
              <td>
                <div style="display:flex;align-items:center;gap:8px;">
                  ${team.logos?.[0]?.href ? `<img src="${escapeHtml(team.logos[0].href)}" alt="${escapeHtml(team.abbreviation)}" style="width:20px;height:20px;object-fit:contain;" loading="lazy" />` : ''}
                  <span style="font-family:var(--font-sans);font-weight:${isFav ? '700' : '500'};">${isFav ? '★ ' : ''}${escapeHtml(team.shortDisplayName || team.displayName || team.abbreviation)}</span>
                </div>
              </td>
              <td>${escapeHtml(wins)}-${escapeHtml(losses)}</td>
              <td>${escapeHtml(pct)}</td>
              <td>${escapeHtml(gb)}</td>
              <td style="color:${String(diff).startsWith('-') ? '#fda4af' : '#6ee7b7'};">${escapeHtml(diff)}</td>
            </tr>
          `;
        })
        .join('');

      return `
        <article class="card">
          <div class="card-header" style="margin-bottom:10px;">
            <span class="card-kicker">${escapeHtml(confName)}</span>
            <span style="font-family:var(--font-mono);font-size:11px;color:var(--text-muted);">${entries.length} 支球队</span>
          </div>
          <div style="overflow-x:auto;">
            <table class="standings-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>球队</th>
                  <th>胜-负</th>
                  <th>胜率</th>
                  <th>胜差</th>
                  <th>净胜</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </article>
      `;
    })
    .join('');
}

async function loadStandings() {
  const reqId = ++standingsRequestId;
  boardSubtitle.textContent = '正在拉取东西部战绩榜...';
  standingsGrid.innerHTML = `<div class="card empty-state" style="grid-column:1 / -1;">Fetching NBA Standings...</div>`;
  try {
    const data = await fetchNbaStandings();
    if (reqId !== standingsRequestId) return;
    cachedStandings = data;
    if (currentView === 'standings') {
      renderStandings();
    }
  } catch (err) {
    if (reqId !== standingsRequestId || currentView !== 'standings') return;
    boardSubtitle.textContent = '战绩榜加载失败';
    standingsGrid.innerHTML = `<div class="card empty-state" style="grid-column:1 / -1;">加载战绩榜失败：${escapeHtml(err.message)}</div>`;
  }
}

// ==================== 站内 Box Score 抽屉 ====================
function isDrawerOpen() {
  return boxscoreDrawer.classList.contains('open');
}

function shouldAutoRefreshDrawer() {
  if (refreshIntervalSec <= 0) return false;
  if (!isDrawerOpen() || !activeDrawerEventId || !drawerRevealed) return false;
  if (drawerGameState === 'in') return true;
  if (drawerGameState === 'pre' && isNearOrPastTipoff(drawerGameTipoffMs)) return true;
  return false;
}

function stopDrawerAutoRefresh() {
  if (drawerRefreshTimer) {
    clearTimeout(drawerRefreshTimer);
    drawerRefreshTimer = null;
  }
  if (drawerWakeTimer) {
    clearTimeout(drawerWakeTimer);
    drawerWakeTimer = null;
  }
}

function setDrawerRefreshButtonState(loading) {
  if (!btnRefreshDrawer) return;
  btnRefreshDrawer.disabled = loading;
  btnRefreshDrawer.textContent = loading ? '↻ 刷新中...' : '↻ 刷新';
}

function updateDrawerMeta({ error = false } = {}) {
  if (!drawerMeta) return;
  if (!drawerRevealed) {
    drawerMeta.textContent = '防剧透已开启 · 确认后加载数据';
    return;
  }

  const updatedPart = drawerLastUpdatedStr ? `更新于 ${escapeHtml(drawerLastUpdatedStr)}` : '';
  const errorPart = error
    ? shouldAutoRefreshDrawer()
      ? '本次刷新失败，稍后自动重试'
      : '本次刷新失败，请点击重试'
    : '';
  const parts = [];

  if (drawerGameState === 'in') {
    if (refreshIntervalSec > 0) {
      parts.push(`<span class="drawer-live-dot">● 自动刷新 ${refreshIntervalSec}s</span>`);
    } else {
      parts.push('自动刷新已关闭');
    }
  } else if (drawerGameState === 'pre') {
    if (refreshIntervalSec > 0 && isNearOrPastTipoff(drawerGameTipoffMs)) {
      parts.push(`<span class="drawer-live-dot">● 等待开赛 · 自动刷新 ${refreshIntervalSec}s</span>`);
    } else if (refreshIntervalSec > 0) {
      parts.push('未开赛 · 开赛前自动刷新');
    } else {
      parts.push('未开赛 · 自动刷新已关闭');
    }
  } else if (drawerGameState === 'post') {
    parts.push('比赛已结束');
  } else if (!updatedPart) {
    parts.push('正在拉取技术统计...');
  }

  if (updatedPart) parts.push(updatedPart);
  if (errorPart) parts.push(`<span style="color:#fda4af;">${errorPart}</span>`);

  drawerMeta.innerHTML = parts.join('<span>·</span>');
}

function scheduleDrawerAutoRefresh() {
  stopDrawerAutoRefresh();
  if (!isDrawerOpen() || !activeDrawerEventId || !drawerRevealed || refreshIntervalSec <= 0) {
    return;
  }

  const scheduledSession = drawerSessionId;
  if (shouldAutoRefreshDrawer()) {
    drawerRefreshTimer = setTimeout(() => {
      drawerRefreshTimer = null;
      if (scheduledSession !== drawerSessionId || !shouldAutoRefreshDrawer()) return;
      if (document.hidden) return;
      loadAndRenderBoxscore(activeDrawerEventId, { silent: true });
    }, refreshIntervalSec * 1000);
    return;
  }

  if (drawerGameState === 'pre' && Number.isFinite(drawerGameTipoffMs)) {
    const waitMs = drawerGameTipoffMs - PRE_GAME_WAKE_LEAD_MS - Date.now();
    if (waitMs > 0 && waitMs <= MAX_WAKE_WAIT_MS) {
      drawerWakeTimer = setTimeout(() => {
        drawerWakeTimer = null;
        if (scheduledSession !== drawerSessionId || !isDrawerOpen() || !drawerRevealed) return;
        updateDrawerMeta();
        if (document.hidden) return;
        loadAndRenderBoxscore(activeDrawerEventId, { silent: true });
      }, waitMs);
    }
  }
}

function showDrawerSpoilerShield(eventId) {
  stopDrawerAutoRefresh();
  drawerRevealed = false;
  drawerConfirmedSpoiler = false;
  btnRefreshDrawer.style.display = 'none';
  updateDrawerMeta();
  drawerBody.innerHTML = `
    <div class="card" style="text-align:center;padding:36px 20px;">
      <div style="font-size:28px;margin-bottom:10px;">🙈</div>
      <div style="font-size:15px;font-weight:600;margin-bottom:8px;">当前已开启「防剧透模式」</div>
      <p style="font-size:13px;color:var(--text-secondary);margin:0 0 18px;">技术统计会直接显示本场实时/终场比分与球员数据。</p>
      <button class="btn btn-primary" id="btnRevealBoxscore">查看本场数据（临时取消防剧透）</button>
    </div>
  `;
  document.getElementById('btnRevealBoxscore').addEventListener('click', () => {
    drawerRevealed = true;
    drawerConfirmedSpoiler = true;
    btnRefreshDrawer.style.display = '';
    loadAndRenderBoxscore(eventId);
  });
}

function closeDrawer() {
  stopDrawerAutoRefresh();
  drawerSessionId += 1;
  activeDrawerEventId = null;
  drawerGameState = null;
  drawerGameTipoffMs = null;
  drawerRevealed = false;
  drawerConfirmedSpoiler = false;
  drawerActiveTeamIdx = 0;
  drawerActiveTeamKey = null;
  drawerPlayFilter = 'auto';
  drawerLastUpdatedStr = '';
  isDrawerFetching = false;
  setDrawerRefreshButtonState(false);
  boxscoreDrawer.classList.remove('open');
  document.body.style.overflow = '';
}

btnRefreshDrawer.addEventListener('click', () => {
  if (!activeDrawerEventId || !drawerRevealed) return;
  loadAndRenderBoxscore(activeDrawerEventId, {
    silent: false,
    preserveContent: Boolean(drawerLastUpdatedStr),
  });
});

btnCloseDrawer.addEventListener('click', closeDrawer);
boxscoreDrawer.addEventListener('click', (e) => {
  if (e.target === boxscoreDrawer) closeDrawer();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isDrawerOpen()) {
    closeDrawer();
  }
});

async function openBoxScoreDrawer(eventId, matchup, state) {
  stopDrawerAutoRefresh();
  drawerSessionId += 1;
  activeDrawerEventId = eventId;
  drawerGameState = state || null;
  const matchedEvent = cachedEvents.find((ev) => String(ev.id) === String(eventId));
  drawerGameTipoffMs = matchedEvent?.date ? new Date(matchedEvent.date).getTime() : null;
  drawerActiveTeamIdx = 0;
  drawerActiveTeamKey = null;
  drawerPlayFilter = 'auto';
  drawerLastUpdatedStr = '';
  isDrawerFetching = false;
  setDrawerRefreshButtonState(false);

  drawerTitle.textContent = matchup || '比赛技术统计';
  drawerBody.scrollTop = 0;
  boxscoreDrawer.classList.add('open');
  document.body.style.overflow = 'hidden';

  if (spoilerFree && state !== 'pre') {
    showDrawerSpoilerShield(eventId);
    return;
  }

  drawerRevealed = true;
  drawerConfirmedSpoiler = !spoilerFree;
  btnRefreshDrawer.style.display = '';
  await loadAndRenderBoxscore(eventId);
}

async function loadAndRenderBoxscore(eventId, { silent = false, preserveContent = false } = {}) {
  if (!eventId || !isDrawerOpen() || activeDrawerEventId !== eventId || !drawerRevealed) return;
  if (silent && isDrawerFetching) return;

  stopDrawerAutoRefresh();
  if (!silent) {
    drawerSessionId += 1;
  }
  const reqSession = drawerSessionId;
  isDrawerFetching = true;

  if (!silent) {
    setDrawerRefreshButtonState(true);
    if (!preserveContent) {
      updateDrawerMeta();
      drawerBody.innerHTML = `<div style="font-family:var(--font-mono);font-size:13px;color:var(--text-muted);padding:32px 0;text-align:center;">正在拉取完整 Box Score...</div>`;
    }
  }

  try {
    const data = await fetchNbaSummary(eventId);
    if (reqSession !== drawerSessionId || !isDrawerOpen() || activeDrawerEventId !== eventId) return;

    const fetchedState = data.header?.competitions?.[0]?.status?.type?.state || null;
    if (spoilerFree && !drawerConfirmedSpoiler && !drawerLastUpdatedStr && fetchedState && fetchedState !== 'pre') {
      drawerGameState = fetchedState;
      showDrawerSpoilerShield(eventId);
      return;
    }

    const prevState = drawerGameState;
    drawerLastUpdatedStr = getShanghaiDate(0).timeStr;
    renderBoxscoreBody(data);
    updateDrawerMeta();

    if (prevState && drawerGameState && prevState !== drawerGameState && currentView === 'games') {
      loadGames(currentOffset, { silent: true });
    }
  } catch (err) {
    if (reqSession !== drawerSessionId || !isDrawerOpen() || activeDrawerEventId !== eventId) return;
    if (!silent && !preserveContent) {
      drawerBody.innerHTML = `<div style="color:#fda4af;padding:24px 0;text-align:center;">暂无法加载技术统计：${escapeHtml(err.message)}</div>`;
    }
    updateDrawerMeta({ error: true });
  } finally {
    if (reqSession === drawerSessionId) {
      isDrawerFetching = false;
      setDrawerRefreshButtonState(false);
      scheduleDrawerAutoRefresh();
    }
  }
}

function getTeamStatValue(teamStatsArr, key) {
  const item = (teamStatsArr || []).find((s) => s.name === key);
  return item?.displayValue ?? '-';
}

function formatPeriodShort(periodNum) {
  const n = Number(periodNum || 0);
  if (!n) return '';
  return n <= 4 ? `Q${n}` : `OT${n - 4}`;
}

function buildWinProbabilitySection(data, away, home) {
  const rawWp = data.winprobability || [];
  if (rawWp.length < 2) return { html: '', points: [] };

  const playsById = new Map();
  for (const p of data.plays || []) {
    if (p?.id != null) playsById.set(String(p.id), p);
  }

  const enriched = rawWp.map((pt, idx) => {
    const pct = Math.max(0, Math.min(1, Number(pt.homeWinPercentage ?? 0.5)));
    const play = pt.playId != null ? playsById.get(String(pt.playId)) : null;
    return {
      idx,
      homePct: pct,
      play,
      period: Number(play?.period?.number || 0),
      clock: play?.clock?.displayValue || '',
      score: play ? `${play.awayScore ?? 0}-${play.homeScore ?? 0}` : '',
      text: play?.text || '',
    };
  });

  // 找出最大胜率转折点
  let biggestSwing = null;
  for (let i = 1; i < enriched.length; i++) {
    const delta = enriched[i].homePct - enriched[i - 1].homePct;
    if (!biggestSwing || Math.abs(delta) > Math.abs(biggestSwing.delta)) {
      biggestSwing = { delta, point: enriched[i] };
    }
  }

  // 记录各节起始点位置（用于垂直分割线）
  const quarterStarts = [];
  let seenPeriod = 0;
  for (let i = 0; i < enriched.length; i++) {
    const p = enriched[i].period;
    if (p > seenPeriod) {
      if (seenPeriod > 0) {
        quarterStarts.push({ period: p, ratio: i / Math.max(1, enriched.length - 1) });
      }
      seenPeriod = p;
    }
  }

  // 下采样到最多 140 个点（保留首尾与最大转折点）
  const maxPts = 140;
  let sampled = enriched;
  if (enriched.length > maxPts) {
    const picked = new Set([0, enriched.length - 1]);
    if (biggestSwing) picked.add(biggestSwing.point.idx);
    const step = (enriched.length - 1) / (maxPts - 1);
    for (let i = 0; i < maxPts; i++) {
      picked.add(Math.round(i * step));
    }
    sampled = Array.from(picked)
      .sort((a, b) => a - b)
      .map((i) => enriched[i]);
  }

  const W = 560;
  const H = 140;
  const padX = 8;
  const padY = 10;
  const plotW = W - padX * 2;
  const plotH = H - padY * 2;
  const midY = padY + plotH / 2;

  const coords = sampled.map((pt, i) => {
    const x = padX + (i / Math.max(1, sampled.length - 1)) * plotW;
    const y = padY + (1 - pt.homePct) * plotH;
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), pt };
  });

  const linePoints = coords.map((c) => `${c.x},${c.y}`).join(' ');
  const firstX = coords[0].x;
  const lastCoord = coords[coords.length - 1];
  const areaPath = `M ${firstX},${midY} ` + coords.map((c) => `L ${c.x},${c.y}`).join(' ') + ` L ${lastCoord.x},${midY} Z`;

  const awayAbbr = away?.team?.abbreviation || 'AWY';
  const homeAbbr = home?.team?.abbreviation || 'HME';
  const latestHomePct = Math.round(lastCoord.pt.homePct * 100);
  const latestAwayPct = 100 - latestHomePct;

  const dividers = quarterStarts.length
    ? quarterStarts
    : [
        { period: 2, ratio: 0.25 },
        { period: 3, ratio: 0.5 },
        { period: 4, ratio: 0.75 },
      ];

  const dividerSvg = dividers
    .map((d) => {
      const x = (padX + d.ratio * plotW).toFixed(1);
      return `
        <line x1="${x}" y1="${padY}" x2="${x}" y2="${H - padY}" stroke="rgba(255,255,255,0.08)" stroke-dasharray="3 3" />
        <text x="${Number(x) + 3}" y="${H - 2}" fill="rgba(161,161,170,0.65)" font-size="9" font-family="monospace">${formatPeriodShort(d.period)}</text>
      `;
    })
    .join('');

  let swingSummary = '移动鼠标或点击曲线查看任意回合胜率变化';
  if (biggestSwing && Math.abs(biggestSwing.delta) >= 0.04) {
    const bp = biggestSwing.point;
    const swingTeam = biggestSwing.delta > 0 ? homeAbbr : awayAbbr;
    const swingVal = Math.round(Math.abs(biggestSwing.delta) * 100);
    const qLabel = bp.period ? `${formatPeriodShort(bp.period)} ${bp.clock}` : '';
    swingSummary = `最大转折：${qLabel ? `${qLabel} · ` : ''}${swingTeam} +${swingVal}%${bp.text ? `（${bp.text}）` : ''}`;
  }

  const clipUid = `wp-${Date.now().toString(36)}-${Math.floor(Math.random() * 999)}`;
  const html = `
    <div class="wp-box">
      <div class="wp-head">
        <span class="card-kicker">胜率走势 · Win Probability</span>
        <div class="wp-legend">
          <span class="wp-legend-item" style="color:#a5b4fc;">
            <span class="wp-dot" style="background:#6366f1;"></span>
            ${escapeHtml(homeAbbr)} ${latestHomePct}%
          </span>
          <span class="wp-legend-item" style="color:#fcd34d;">
            <span class="wp-dot" style="background:#f59e0b;"></span>
            ${escapeHtml(awayAbbr)} ${latestAwayPct}%
          </span>
        </div>
      </div>
      <div class="wp-svg-wrap" id="wpSvgWrap">
        <svg class="wp-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="比赛胜率走势图">
          <defs>
            <clipPath id="${clipUid}-home">
              <rect x="0" y="0" width="${W}" height="${midY}" />
            </clipPath>
            <clipPath id="${clipUid}-away">
              <rect x="0" y="${midY}" width="${W}" height="${H - midY}" />
            </clipPath>
          </defs>
          <rect x="${padX}" y="${padY}" width="${plotW}" height="${plotH}" rx="6" fill="rgba(0,0,0,0.26)" stroke="rgba(255,255,255,0.06)" />
          <line x1="${padX}" y1="${midY}" x2="${W - padX}" y2="${midY}" stroke="rgba(255,255,255,0.22)" stroke-dasharray="4 4" />
          ${dividerSvg}
          <text x="${padX + 4}" y="${padY + 11}" fill="rgba(165,180,252,0.8)" font-size="9.5" font-family="monospace">${escapeHtml(homeAbbr)} 100%</text>
          <text x="${padX + 4}" y="${H - padY - 4}" fill="rgba(252,211,77,0.8)" font-size="9.5" font-family="monospace">${escapeHtml(awayAbbr)} 100%</text>
          <path d="${areaPath}" fill="rgba(99,102,241,0.26)" clip-path="url(#${clipUid}-home)" />
          <path d="${areaPath}" fill="rgba(245,158,11,0.24)" clip-path="url(#${clipUid}-away)" />
          <polyline fill="none" stroke="#818cf8" stroke-width="2" points="${linePoints}" clip-path="url(#${clipUid}-home)" />
          <polyline fill="none" stroke="#f59e0b" stroke-width="2" points="${linePoints}" clip-path="url(#${clipUid}-away)" />
          <line id="wpHoverLine" x1="${lastCoord.x}" y1="${padY}" x2="${lastCoord.x}" y2="${H - padY}" stroke="rgba(255,255,255,0.45)" stroke-width="1" stroke-dasharray="2 2" opacity="0" />
          <circle id="wpHoverDot" cx="${lastCoord.x}" cy="${lastCoord.y}" r="4" fill="#fff" stroke="${lastCoord.pt.homePct >= 0.5 ? '#6366f1' : '#f59e0b'}" stroke-width="2" />
        </svg>
      </div>
      <div class="wp-tooltip" id="wpTooltip" data-default="${escapeHtml(swingSummary)}">${escapeHtml(swingSummary)}</div>
    </div>
  `;

  return { html, coords, awayAbbr, homeAbbr, plotX: padX, plotW };
}

function buildPlaysSection(data, away, home) {
  const allPlays = (data.plays || []).filter((p) => p && p.text);
  if (!allPlays.length) return { html: '' };

  const awayId = String(away?.team?.id ?? away?.id ?? '');
  const homeId = String(home?.team?.id ?? home?.id ?? '');
  const awayAbbr = away?.team?.abbreviation || 'AWY';
  const homeAbbr = home?.team?.abbreviation || 'HME';

  const clutchPlays = allPlays.filter((p) => {
    const period = Number(p.period?.number || 0);
    if (period < 4) return false;
    const sec = parseClockSeconds(null, p.clock?.displayValue);
    const isEndWindow = period > 4 || sec <= 120;
    if (!isEndWindow) return false;
    const typeText = String(p.type?.text || '').toLowerCase();
    const isNoise = typeText.includes('substitution') || typeText.includes('timeout') || typeText.includes('end period');
    return !isNoise;
  });

  const activeFilter =
    drawerPlayFilter === 'auto'
      ? clutchPlays.length > 0
        ? 'clutch'
        : 'recent'
      : drawerPlayFilter;

  const recentPlays = allPlays
    .filter((p) => !String(p.type?.text || '').toLowerCase().includes('substitution'))
    .slice(-14)
    .reverse();

  const renderRows = (mode) => {
    const list = mode === 'clutch' ? [...clutchPlays].reverse() : recentPlays;
    if (!list.length) {
      return `<div style="padding:18px 12px;text-align:center;font-size:12px;color:var(--text-muted);border:1px solid rgba(255,255,255,0.06);border-radius:10px;">尚未进入末节最后 2 分钟关键时刻（Clutch Time）</div>`;
    }
    return list
      .map((p) => {
        const periodTag = formatPeriodShort(p.period?.number);
        const clockTag = p.clock?.displayValue || '';
        const scoreTag = `${p.awayScore ?? 0}:${p.homeScore ?? 0}`;
        const teamId = String(p.team?.id ?? '');
        const teamTag = teamId === awayId ? awayAbbr : teamId === homeId ? homeAbbr : '';
        const isScoring = Boolean(p.scoringPlay && Number(p.scoreValue) > 0);
        const isHot = isScoring && Math.abs(Number(p.awayScore ?? 0) - Number(p.homeScore ?? 0)) <= 5 && Number(p.period?.number || 0) >= 4;
        const rowClass = isHot ? 'clutch-hot' : isScoring ? 'scoring' : '';
        const ptsBadge = isScoring ? `<span class="play-pts-badge">+${escapeHtml(p.scoreValue)}</span>` : '';
        return `
          <div class="play-row ${rowClass}">
            <span class="play-clock">${escapeHtml(`${periodTag} ${clockTag}`.trim())}</span>
            <span class="play-score">${escapeHtml(scoreTag)}</span>
            <div class="play-text">${teamTag ? `<strong>${escapeHtml(teamTag)}</strong> · ` : ''}${escapeHtml(p.text)}${ptsBadge}</div>
          </div>
        `;
      })
      .join('');
  };

  const html = `
    <div class="plays-box">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px;flex-wrap:wrap;">
        <span class="card-kicker">关键回合 · Clutch &amp; Live Plays</span>
        <div class="qotd-tabs">
          <button class="qotd-tab ${activeFilter === 'clutch' ? 'active' : ''}" data-play-filter="clutch">🔥 关键时刻${clutchPlays.length ? ` (${clutchPlays.length})` : ''}</button>
          <button class="qotd-tab ${activeFilter === 'recent' ? 'active' : ''}" data-play-filter="recent">⚡ 最新回合</button>
        </div>
      </div>
      <div class="plays-list" id="playsListContainer">${renderRows(activeFilter)}</div>
    </div>
  `;

  return { html, renderRows };
}

function renderBoxscoreBody(data) {
  const prevScrollTop = drawerBody.scrollTop;
  const prevBoxScrollLefts = Array.from(drawerBody.querySelectorAll('.box-scroll')).map((el) => el.scrollLeft);

  const comp = data.header?.competitions?.[0];
  const competitors = comp?.competitors || [];
  const away = competitors.find((c) => c.homeAway === 'away') || competitors[0];
  const home = competitors.find((c) => c.homeAway === 'home') || competitors[1];
  const state = comp?.status?.type?.state || null;
  const statusText = comp?.status?.type?.shortDetail || comp?.status?.type?.description || '';

  drawerGameState = state;
  if (comp?.date) {
    const tipoffMs = new Date(comp.date).getTime();
    if (Number.isFinite(tipoffMs)) {
      drawerGameTipoffMs = tipoffMs;
    }
  }

  drawerTitle.textContent = `${away?.team?.abbreviation || 'AWY'} @ ${home?.team?.abbreviation || 'HME'} · ${statusText}`;

  const awayLogo = away?.team?.logos?.[0]?.href || away?.team?.logo || '';
  const homeLogo = home?.team?.logos?.[0]?.href || home?.team?.logo || '';

  const matchupHtml = `
    <div class="drawer-matchup">
      <div class="drawer-team-box">
        ${awayLogo ? `<img src="${escapeHtml(awayLogo)}" style="width:42px;height:42px;object-fit:contain;" />` : ''}
        <div style="font-weight:600;font-size:14px;">${escapeHtml(away?.team?.displayName || away?.team?.abbreviation || '客队')}</div>
        <div style="font-family:var(--font-mono);font-size:11px;color:var(--text-muted);">${escapeHtml(away?.record?.[0]?.summary || '')}</div>
      </div>
      <div style="text-align:center;">
        <div class="drawer-team-score">${state === 'pre' ? 'VS' : `${escapeHtml(away?.score ?? 0)} : ${escapeHtml(home?.score ?? 0)}`}</div>
        <div style="font-family:var(--font-mono);font-size:11px;color:var(--text-muted);margin-top:4px;">${escapeHtml(statusText)}</div>
      </div>
      <div class="drawer-team-box">
        ${homeLogo ? `<img src="${escapeHtml(homeLogo)}" style="width:42px;height:42px;object-fit:contain;" />` : ''}
        <div style="font-weight:600;font-size:14px;">${escapeHtml(home?.team?.displayName || home?.team?.abbreviation || '主队')}</div>
        <div style="font-family:var(--font-mono);font-size:11px;color:var(--text-muted);">${escapeHtml(home?.record?.[0]?.summary || '')}</div>
      </div>
    </div>
  `;

  if (state === 'pre' || !(data.boxscore?.players || []).length) {
    const tipoff = formatShanghaiEventTime(comp?.date);
    const venue = data.gameInfo?.venue?.fullName || '';
    const emptyTip =
      state === 'in'
        ? '比赛已开始，正在等待单节比分与球员技术统计同步...'
        : '比赛尚未开始，开赛后将展示单节比分与完整球员技术统计';
    drawerBody.innerHTML = `
      ${matchupHtml}
      <div class="card" style="text-align:center;padding:32px 18px;">
        <div style="font-size:14px;margin-bottom:6px;">${emptyTip}</div>
        <div style="font-family:var(--font-mono);font-size:12px;color:var(--text-muted);">上海时间 ${tipoff.mdhm}${venue ? ` · ${escapeHtml(venue)}` : ''}</div>
      </div>
    `;
    drawerBody.scrollTop = prevScrollTop;
    return;
  }

  // 单节比分表
  const maxQ = Math.max(away?.linescores?.length || 0, home?.linescores?.length || 0, 4);
  const qHeaders = Array.from({ length: maxQ }, (_, i) => (i < 4 ? `Q${i + 1}` : `OT${i - 3}`));
  const linescoreHtml = `
    <div style="margin-bottom:16px;">
      <div class="card-kicker" style="margin-bottom:8px;">单节比分 · Linescore</div>
      <div class="box-scroll">
        <table class="box-table">
          <thead>
            <tr>
              <th>球队</th>
              ${qHeaders.map((q) => `<th>${q}</th>`).join('')}
              <th>总分</th>
            </tr>
          </thead>
          <tbody>
            ${[away, home]
              .map((team) => {
                const ls = team?.linescores || [];
                return `
                  <tr>
                    <td><strong>${escapeHtml(team?.team?.abbreviation || '-')}</strong></td>
                    ${qHeaders.map((_, i) => `<td>${escapeHtml(ls[i]?.displayValue ?? '-')}</td>`).join('')}
                    <td><strong>${escapeHtml(team?.score ?? '-')}</strong></td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  // 球队命中率与关键项对比
  const teamBoxes = data.boxscore?.teams || [];
  const awayTeamId = away?.team?.id ?? away?.id;
  const homeTeamId = home?.team?.id ?? home?.id;
  const awayBox = teamBoxes.find((t) => awayTeamId != null && String(t.team?.id) === String(awayTeamId)) || teamBoxes[0];
  const homeBox = teamBoxes.find((t) => homeTeamId != null && String(t.team?.id) === String(homeTeamId)) || teamBoxes[1];
  const statPairs = [
    ['投篮命中率', 'fieldGoalPct', '%'],
    ['三分命中率', 'threePointFieldGoalPct', '%'],
    ['罚球命中率', 'freeThrowPct', '%'],
    ['总篮板', 'totalRebounds', ''],
    ['助攻', 'assists', ''],
    ['失误', 'turnovers', ''],
  ];

  const formatStatWithSuffix = (val, suffix) => {
    const text = String(val ?? '-');
    if (text === '-' || !suffix || text.endsWith(suffix)) return escapeHtml(text);
    return `${escapeHtml(text)}${suffix}`;
  };

  const teamCompareHtml = `
    <div class="card-kicker">球队核心对比 · Team Stats</div>
    <div class="team-stat-grid">
      ${statPairs
        .map(([label, key, suffix]) => {
          const av = getTeamStatValue(awayBox?.statistics, key);
          const hv = getTeamStatValue(homeBox?.statistics, key);
          return `
            <div class="team-stat-cell">
              <div style="font-size:11px;color:var(--text-muted);margin-bottom:4px;">${label}</div>
              <div style="font-size:13px;font-weight:600;">
                ${formatStatWithSuffix(av, suffix)} <span style="color:var(--text-muted);">vs</span> ${formatStatWithSuffix(hv, suffix)}
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;

  // 球员数据表（带主客队切换）
  const playersTeams = data.boxscore?.players || [];
  const desiredCols = ['MIN', 'PTS', 'REB', 'AST', 'STL', 'BLK', 'FG', '3PT', '+/-'];
  const getTeamTabKey = (pt, idx) => String(pt?.team?.id || pt?.team?.abbreviation || idx);

  function renderPlayerTable(teamIdx) {
    const teamBlock = playersTeams[teamIdx];
    const statBlock = teamBlock?.statistics?.[0];
    const athletes = statBlock?.athletes || [];
    if (!statBlock || !athletes.length) {
      return '<div style="padding:16px;color:var(--text-muted);text-align:center;">暂无球员统计，稍后自动同步</div>';
    }
    const labels = statBlock.labels || [];
    const colIndices = desiredCols
      .map((name) => ({ name, idx: labels.indexOf(name) }))
      .filter((c) => c.idx !== -1);

    const starters = athletes.filter((a) => a.starter);
    const bench = athletes.filter((a) => !a.starter);

    const renderGroup = (group, groupLabel) => {
      if (!group.length) return '';
      return `
        <tr>
          <td colspan="${colIndices.length + 1}" style="color:var(--text-muted);font-size:11px;background:rgba(255,255,255,0.02);">${groupLabel}</td>
        </tr>
        ${group
          .map((row) => {
            const name = row.athlete?.shortName || row.athlete?.displayName || '-';
            if (row.didNotPlay) {
              return `
                <tr class="dnp-row">
                  <td>${escapeHtml(name)}</td>
                  <td colspan="${colIndices.length}" style="text-align:left;">DNP${row.reason ? ` (${escapeHtml(row.reason)})` : ''}</td>
                </tr>
              `;
            }
            const stats = row.stats || [];
            return `
              <tr>
                <td><strong>${escapeHtml(name)}</strong></td>
                ${colIndices.map((c) => `<td>${escapeHtml(stats[c.idx] ?? '-')}</td>`).join('')}
              </tr>
            `;
          })
          .join('')}
      `;
    };

    return `
      <div class="box-scroll">
        <table class="box-table">
          <thead>
            <tr>
              <th>球员</th>
              ${colIndices.map((c) => `<th>${escapeHtml(c.name)}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${renderGroup(starters, '首发 · Starters')}
            ${renderGroup(bench, '替补 · Bench')}
          </tbody>
        </table>
      </div>
    `;
  }

  if (drawerActiveTeamKey != null) {
    const matchedIdx = playersTeams.findIndex((pt, idx) => getTeamTabKey(pt, idx) === drawerActiveTeamKey);
    if (matchedIdx !== -1) {
      drawerActiveTeamIdx = matchedIdx;
    }
  }
  if (drawerActiveTeamIdx < 0 || drawerActiveTeamIdx >= playersTeams.length) {
    drawerActiveTeamIdx = 0;
  }
  if (playersTeams[drawerActiveTeamIdx]) {
    drawerActiveTeamKey = getTeamTabKey(playersTeams[drawerActiveTeamIdx], drawerActiveTeamIdx);
  }

  const wpSection = buildWinProbabilitySection(data, away, home);
  const playsSection = buildPlaysSection(data, away, home);

  const prevPlaysScrollTop = document.getElementById('playsListContainer')?.scrollTop || 0;

  drawerBody.innerHTML = `
    ${matchupHtml}
    ${linescoreHtml}
    ${wpSection.html}
    ${playsSection.html}
    ${teamCompareHtml}
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;">
      <span class="card-kicker">球员数据 · Player Box Score</span>
      <div class="qotd-tabs">
        ${playersTeams
          .map(
            (pt, i) =>
              `<button class="qotd-tab ${i === drawerActiveTeamIdx ? 'active' : ''}" data-box-team="${i}">${escapeHtml(pt.team?.abbreviation || `Team ${i + 1}`)}</button>`
          )
          .join('')}
      </div>
    </div>
    <div id="playerBoxContainer">${renderPlayerTable(drawerActiveTeamIdx)}</div>
  `;

  drawerBody.scrollTop = prevScrollTop;
  drawerBody.querySelectorAll('.box-scroll').forEach((el, idx) => {
    if (prevBoxScrollLefts[idx] != null) {
      el.scrollLeft = prevBoxScrollLefts[idx];
    }
  });
  const nextPlaysList = document.getElementById('playsListContainer');
  if (nextPlaysList && prevPlaysScrollTop) {
    nextPlaysList.scrollTop = prevPlaysScrollTop;
  }

  // 绑定胜率走势图悬停/点击提示
  if (wpSection.coords?.length) {
    const svgWrap = document.getElementById('wpSvgWrap');
    const tooltip = document.getElementById('wpTooltip');
    const hoverLine = document.getElementById('wpHoverLine');
    const hoverDot = document.getElementById('wpHoverDot');
    if (svgWrap && tooltip && hoverLine && hoverDot) {
      const updateHover = (clientX) => {
        const rect = svgWrap.getBoundingClientRect();
        if (!rect.width) return;
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        const idx = Math.round(ratio * (wpSection.coords.length - 1));
        const item = wpSection.coords[idx];
        if (!item) return;
        const hp = Math.round(item.pt.homePct * 100);
        const ap = 100 - hp;
        hoverLine.setAttribute('x1', String(item.x));
        hoverLine.setAttribute('x2', String(item.x));
        hoverLine.setAttribute('opacity', '1');
        hoverDot.setAttribute('cx', String(item.x));
        hoverDot.setAttribute('cy', String(item.y));
        hoverDot.setAttribute('stroke', hp >= 50 ? '#6366f1' : '#f59e0b');
        const qInfo = item.pt.period ? `${formatPeriodShort(item.pt.period)} ${item.pt.clock}` : '';
        const scoreInfo = item.pt.score ? ` · 比分 ${item.pt.score}` : '';
        const textInfo = item.pt.text ? ` · ${item.pt.text}` : '';
        tooltip.textContent = `${qInfo ? `${qInfo} · ` : ''}${wpSection.homeAbbr} ${hp}% / ${wpSection.awayAbbr} ${ap}%${scoreInfo}${textInfo}`;
      };
      const resetHover = () => {
        const last = wpSection.coords[wpSection.coords.length - 1];
        hoverLine.setAttribute('opacity', '0');
        hoverDot.setAttribute('cx', String(last.x));
        hoverDot.setAttribute('cy', String(last.y));
        hoverDot.setAttribute('stroke', last.pt.homePct >= 0.5 ? '#6366f1' : '#f59e0b');
        tooltip.textContent = tooltip.dataset.default || '';
      };
      svgWrap.addEventListener('pointermove', (e) => updateHover(e.clientX));
      svgWrap.addEventListener('click', (e) => updateHover(e.clientX));
      svgWrap.addEventListener('pointerleave', resetHover);
    }
  }

  // 绑定关键回合 / 最新回合切换
  if (playsSection.renderRows) {
    drawerBody.querySelectorAll('[data-play-filter]').forEach((tab) => {
      tab.addEventListener('click', () => {
        drawerBody.querySelectorAll('[data-play-filter]').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        drawerPlayFilter = tab.dataset.playFilter;
        const container = document.getElementById('playsListContainer');
        if (container) {
          container.innerHTML = playsSection.renderRows(drawerPlayFilter);
          container.scrollTop = 0;
        }
      });
    });
  }

  drawerBody.querySelectorAll('[data-box-team]').forEach((tab) => {
    tab.addEventListener('click', () => {
      drawerBody.querySelectorAll('[data-box-team]').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      drawerActiveTeamIdx = Number(tab.dataset.boxTeam);
      drawerActiveTeamKey = getTeamTabKey(playersTeams[drawerActiveTeamIdx], drawerActiveTeamIdx);
      document.getElementById('playerBoxContainer').innerHTML = renderPlayerTable(drawerActiveTeamIdx);
    });
  });
}

// ==================== 加载与视图控制 ====================
function shouldAutoRefreshGames() {
  if (refreshIntervalSec <= 0 || currentView !== 'games') return false;
  if (hasLiveGame(cachedEvents)) return true;
  if (currentOffset === 0 && cachedEvents.some(isGameImminent)) return true;
  return false;
}

function stopGamesAutoRefresh() {
  if (refreshTimer) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
  if (gamesWakeTimer) {
    clearTimeout(gamesWakeTimer);
    gamesWakeTimer = null;
  }
}

async function loadGames(offset, { silent = false } = {}) {
  if (silent && isFetching) return;

  stopGamesAutoRefresh();
  if (!silent) {
    gamesRequestId += 1;
  }
  const reqId = gamesRequestId;
  isFetching = true;
  currentOffset = offset;
  const sh = getShanghaiDate(offset);

  if (!silent) {
    boardSubtitle.textContent = `正在拉取 ${sh.displayDate}（上海时间）赛程...`;
    gamesGrid.innerHTML = `
      <div class="card empty-state">
        <div style="font-family:var(--font-mono);font-size:13px;">Fetching NBA scoreboard (Asia/Shanghai)...</div>
      </div>
    `;
  }

  try {
    const data = await fetchNbaScoreboardByShanghaiOffset(offset);
    if (reqId !== gamesRequestId) return;
    cachedEvents = data.events || [];
    lastUpdatedStr = getShanghaiDate(0).timeStr;
    if (currentView === 'games') renderGames();
    if (offset === 0) checkGameAlerts(cachedEvents);
  } catch (err) {
    if (reqId !== gamesRequestId) return;
    if (!silent && currentView === 'games') {
      boardSubtitle.textContent = `加载失败`;
      gamesGrid.innerHTML = `
        <div class="card empty-state">
          <div style="margin-bottom:8px;">暂时无法连接到 NBA 数据源</div>
          <div style="font-size:12px;color:var(--text-muted);">${escapeHtml(err.message)}</div>
        </div>
      `;
    }
  } finally {
    if (reqId === gamesRequestId) {
      isFetching = false;
      scheduleAutoRefresh();
    }
  }
}

function scheduleAutoRefresh() {
  stopGamesAutoRefresh();
  if (refreshIntervalSec <= 0 || currentView !== 'games') return;

  const scheduledReqId = gamesRequestId;
  if (shouldAutoRefreshGames()) {
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      if (scheduledReqId !== gamesRequestId || !shouldAutoRefreshGames()) return;
      if (document.hidden) return;
      loadGames(currentOffset, { silent: true });
    }, refreshIntervalSec * 1000);
    return;
  }

  if (currentOffset === 0) {
    const now = Date.now();
    let earliestWait = Infinity;
    for (const ev of cachedEvents) {
      if (ev?.status?.type?.state !== 'pre' || !ev?.date) continue;
      const tipoffMs = new Date(ev.date).getTime();
      if (!Number.isFinite(tipoffMs)) continue;
      const waitMs = tipoffMs - PRE_GAME_WAKE_LEAD_MS - now;
      if (waitMs > 0 && waitMs < earliestWait) {
        earliestWait = waitMs;
      }
    }
    if (Number.isFinite(earliestWait) && earliestWait <= MAX_WAKE_WAIT_MS) {
      gamesWakeTimer = setTimeout(() => {
        gamesWakeTimer = null;
        if (scheduledReqId !== gamesRequestId || refreshIntervalSec <= 0 || currentView !== 'games' || currentOffset !== 0) return;
        if (document.hidden) return;
        loadGames(currentOffset, { silent: true });
      }, earliestWait);
    }
  }
}

document.querySelectorAll('.view-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.view-tab').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    currentView = btn.dataset.view;

    if (currentView === 'games') {
      dateTabs.style.display = 'flex';
      gamesGrid.style.display = 'grid';
      standingsGrid.style.display = 'none';
      if (!isFetching || lastUpdatedStr) {
        renderGames();
      }
      scheduleAutoRefresh();
    } else {
      dateTabs.style.display = 'none';
      gamesGrid.style.display = 'none';
      standingsGrid.style.display = 'grid';
      stopGamesAutoRefresh();
      if (cachedStandings) {
        renderStandings();
      } else {
        loadStandings();
      }
    }
  });
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (shouldAutoRefreshGames()) {
    loadGames(currentOffset, { silent: true });
  }
  if (shouldAutoRefreshDrawer()) {
    loadAndRenderBoxscore(activeDrawerEventId, { silent: true });
  }
});

document.querySelectorAll('.date-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.date-tab').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    loadGames(Number(btn.dataset.offset));
  });
});

favTeamSelect.addEventListener('change', () => {
  favTeam = favTeamSelect.value;
  localStorage.setItem('nba_fav_team', favTeam);
  if (currentView === 'games') {
    renderGames();
  } else {
    renderStandings();
  }
});

autoRefreshSelect.addEventListener('change', () => {
  refreshIntervalSec = Number(autoRefreshSelect.value);
  localStorage.setItem('nba_refresh_sec', String(refreshIntervalSec));
  if (currentView === 'games') {
    renderGames();
    scheduleAutoRefresh();
  }
  if (isDrawerOpen()) {
    updateDrawerMeta();
    scheduleDrawerAutoRefresh();
  }
});

if (btnAlerts) {
  btnAlerts.addEventListener('click', async () => {
    if (alertsEnabled) {
      alertsEnabled = false;
      localStorage.setItem(ALERTS_STORAGE_KEY, '0');
      updateAlertsBtn();
      showAlertToast('已关闭 NBA 赛况桌面提醒');
      return;
    }

    if (typeof Notification === 'undefined') {
      showAlertToast('当前浏览器环境不支持桌面通知（需 HTTPS 或 localhost）');
      return;
    }

    let perm = Notification.permission;
    if (perm === 'default') {
      try {
        perm = await Notification.requestPermission();
      } catch (_) {
        perm = 'denied';
      }
    }

    if (perm !== 'granted') {
      alertsEnabled = false;
      localStorage.setItem(ALERTS_STORAGE_KEY, '0');
      updateAlertsBtn();
      showAlertToast('通知权限未授予，请在浏览器地址栏权限设置中允许通知');
      return;
    }

    alertsEnabled = true;
    localStorage.setItem(ALERTS_STORAGE_KEY, '1');
    updateAlertsBtn();
    showAlertToast('已开启提醒：主队开赛前 5 分钟 & 末节最后 2 分钟分差≤5 分时通知');
    try {
      new Notification('🏀 NBA 赛况提醒已开启', {
        body: '将在主队开赛前 5 分钟或比赛进入末节决胜时刻时通知你',
        icon: '../assets/icon.svg',
      });
    } catch (_) {}
    if (currentOffset === 0) checkGameAlerts(cachedEvents);
  });
}

btnSpoiler.addEventListener('click', () => {
  spoilerFree = !spoilerFree;
  localStorage.setItem('nba_spoiler_free', spoilerFree ? '1' : '0');
  updateSpoilerBtn();
  if (currentView === 'games') renderGames();
});

document.getElementById('btnRefresh').addEventListener('click', () => {
  if (currentView === 'games') {
    loadGames(currentOffset);
  } else {
    loadStandings();
  }
});

loadGames(0);
