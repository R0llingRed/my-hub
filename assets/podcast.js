import { copyText, escapeHtml, startClock } from './common.js';

startClock(
  document.getElementById('clockDate'),
  document.getElementById('clockTime')
);

const STATE_KEY = 'podcast_state_v1';
const PAGE_SIZE = 24;

const searchInput = document.getElementById('podcastSearchInput');
const btnClearSearch = document.getElementById('btnClearSearch');
const statsPill = document.getElementById('podcastStatsPill');
const heroNote = document.getElementById('podcastHeroNote');
const domainChipsEl = document.getElementById('domainChips');
const showChipsEl = document.getElementById('showChips');
const statusFilterGroup = document.getElementById('statusFilterGroup');
const contentEl = document.getElementById('podcastContent');

const drawerBackdrop = document.getElementById('podcastDrawer');
const drawerShowBadge = document.getElementById('drawerShowBadge');
const drawerMetaText = document.getElementById('drawerMetaText');
const drawerBody = document.getElementById('podcastDrawerBody');
const btnCloseDrawer = document.getElementById('btnClosePodcastDrawer');

const viewTabs = Array.from(document.querySelectorAll('[data-view]'));
const exampleBtns = Array.from(document.querySelectorAll('[data-example]'));

let indexData = { meta: {}, synonyms: {}, shows: [], eras: [], episodes: [] };
let showMap = new Map();
let activeView = 'search'; // 'search' | 'timeline' | 'guests'
let activeDomain = 'all';
let activeShow = 'all';
let activeStatus = 'all'; // 'all' | 'want' | 'listened'
let queryText = '';
let activeDrawerEpId = null;
let drawerNoteTimer = null;
let visibleCount = PAGE_SIZE;

const GUEST_PREVIEW_LIMIT = 6;
const expandedGuests = new Set();
const fullExpandedGuests = new Set();
let onlyMultiEpGuests = false;

const ERA_PREVIEW_LIMIT = 6;
const expandedEras = new Set();
const fullExpandedEras = new Set();

function flushDrawerNote() {
  if (drawerNoteTimer) {
    clearTimeout(drawerNoteTimer);
    drawerNoteTimer = null;
  }
  if (!activeDrawerEpId) return;
  const noteEl = document.getElementById('drawerNoteInput');
  if (!noteEl) return;
  patchEpState(activeDrawerEpId, { note: noteEl.value });
}

// ==================== 本地收藏/已听/笔记状态 ====================
function loadState() {
  try {
    const raw = JSON.parse(localStorage.getItem(STATE_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch (_) {
    return {};
  }
}

function saveState(next) {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(next));
  } catch (_) {}
}

let userState = loadState();

function getEpState(epId) {
  return userState[epId] || { want: false, listened: false, note: '' };
}

function patchEpState(epId, patch) {
  const prev = getEpState(epId);
  userState = {
    ...userState,
    [epId]: { ...prev, ...patch },
  };
  saveState(userState);
  updateStatusCounts();
}

function isSafeHttpUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url);
}

function resolveCnApplePodcastLink(rawUrl, showMeta) {
  if (isSafeHttpUrl(rawUrl)) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.hostname.toLowerCase() === 'podcasts.apple.com') {
        const pathParts = parsed.pathname.split('/').filter(Boolean);
        if (pathParts[0] && pathParts[0].toLowerCase() === 'cn') {
          return { url: parsed.toString(), isShowFallback: false };
        }
        if (pathParts[0] && /^[a-z]{2}$/i.test(pathParts[0])) {
          pathParts[0] = 'cn';
          parsed.pathname = `/${pathParts.join('/')}`;
        } else {
          parsed.pathname = `/cn/${pathParts.join('/')}`;
        }
        return { url: parsed.toString(), isShowFallback: false };
      }
      return { url: parsed.toString(), isShowFallback: false };
    } catch (_) {
      return { url: rawUrl, isShowFallback: false };
    }
  }
  if (showMeta?.appleId) {
    return {
      url: `https://podcasts.apple.com/cn/podcast/id${encodeURIComponent(showMeta.appleId)}`,
      isShowFallback: true,
    };
  }
  return { url: '', isShowFallback: false };
}

// ==================== 文本高亮与检索引擎 ====================
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlightText(rawText, highlightTerms) {
  const text = String(rawText ?? '');
  if (!text) return '';
  if (!highlightTerms || highlightTerms.length === 0) return escapeHtml(text);

  const uniqueTerms = Array.from(
    new Set(highlightTerms.map((t) => t.trim()).filter(Boolean))
  ).sort((a, b) => b.length - a.length);

  if (uniqueTerms.length === 0) return escapeHtml(text);

  const pattern = new RegExp(`(${uniqueTerms.map(escapeRegex).join('|')})`, 'gi');
  const parts = text.split(pattern);
  return parts
    .map((part, idx) =>
      idx % 2 === 1 ? `<mark class="podcast-hl">${escapeHtml(part)}</mark>` : escapeHtml(part)
    )
    .join('');
}

function expandToken(token) {
  const lower = token.toLowerCase();
  const synMap = indexData.synonyms || {};
  const expanded = new Set([lower]);

  for (const [key, list] of Object.entries(synMap)) {
    const kLower = key.toLowerCase();
    const listLowers = Array.isArray(list) ? list.map((x) => String(x).toLowerCase()) : [];
    if (kLower === lower) {
      for (const item of listLowers) expanded.add(item);
    }
  }

  return Array.from(expanded);
}

function scoreEpisodeForToken(ep, rawToken) {
  const token = rawToken.toLowerCase();
  const candidates = expandToken(rawToken);

  const tags = (ep.tags || []).map((t) => ({ orig: t, low: t.toLowerCase() }));
  const entities = (ep.entities || []).map((t) => ({ orig: t, low: t.toLowerCase() }));
  const guests = (ep.guests || []).map((t) => ({ orig: t, low: t.toLowerCase() }));
  const books = (ep.books || []).map((t) => ({ orig: t, low: t.toLowerCase() }));
  const domains = (ep.domains || []).map((t) => ({ orig: t, low: t.toLowerCase() }));
  const titleLow = (ep.title || '').toLowerCase();
  const showLow = `${ep.show || ''} ${ep.ep || ''}`.toLowerCase();
  const eraLow = (ep.era || '').toLowerCase();
  const summaryLow = (ep.summary || '').toLowerCase();
  const highlightsLow = (ep.highlights || []).join(' ').toLowerCase();

  let bestScore = 0;
  let reason = null;
  let matchedTerms = [];

  for (const cand of candidates) {
    const isSynonym = cand !== token;
    const factor = isSynonym ? 0.55 : 1;

    // 1. 精确标签命中
    const exactTag = tags.find((t) => t.low === cand);
    if (exactTag) {
      const s = Math.round(120 * factor);
      if (s > bestScore) {
        bestScore = s;
        reason = isSynonym ? `关联标签 · ${exactTag.orig}` : `命中标签 · ${exactTag.orig}`;
      }
      matchedTerms.push(exactTag.orig);
    }

    // 2. 标题命中
    if (titleLow.includes(cand)) {
      const s = Math.round(100 * factor);
      if (s > bestScore) {
        bestScore = s;
        reason = isSynonym ? `关联标题 · ${cand}` : `命中标题`;
      }
      matchedTerms.push(cand);
    }

    // 3. 嘉宾命中
    const guestHit = guests.find((g) => g.low.includes(cand));
    if (guestHit) {
      const s = Math.round(95 * factor);
      if (s > bestScore) {
        bestScore = s;
        reason = `命中嘉宾 · ${guestHit.orig}`;
      }
      matchedTerms.push(guestHit.orig);
    }

    // 4. 实体/人物命中
    const entityHit = entities.find((e) => e.low.includes(cand));
    if (entityHit) {
      const s = Math.round(90 * factor);
      if (s > bestScore) {
        bestScore = s;
        reason = isSynonym ? `关联实体 · ${entityHit.orig}` : `命中实体 · ${entityHit.orig}`;
      }
      matchedTerms.push(entityHit.orig);
    }

    // 5. 部分标签命中
    const partialTag = tags.find((t) => t.low.includes(cand));
    if (partialTag) {
      const s = Math.round(70 * factor);
      if (s > bestScore) {
        bestScore = s;
        reason = isSynonym ? `关联标签 · ${partialTag.orig}` : `命中标签 · ${partialTag.orig}`;
      }
      matchedTerms.push(partialTag.orig);
    }

    // 6. 书目命中
    const bookHit = books.find((b) => b.low.includes(cand));
    if (bookHit) {
      const s = Math.round(65 * factor);
      if (s > bestScore) {
        bestScore = s;
        reason = `提及书目 · ${bookHit.orig}`;
      }
      matchedTerms.push(cand);
    }

    // 7. 节目名 / 期号
    if (showLow.includes(cand)) {
      const s = Math.round(60 * factor);
      if (s > bestScore) {
        bestScore = s;
        reason = `命中节目 · ${ep.show}`;
      }
      matchedTerms.push(cand);
    }

    // 8. 朝代 / 领域
    const domainHit = domains.find((d) => d.low.includes(cand));
    if (eraLow.includes(cand) || domainHit) {
      const s = Math.round(55 * factor);
      if (s > bestScore) {
        bestScore = s;
        reason = `命中时代/领域 · ${eraLow.includes(cand) ? ep.era : domainHit.orig}`;
      }
      matchedTerms.push(cand);
    }

    // 9. 摘要与要点
    if (summaryLow.includes(cand) || highlightsLow.includes(cand)) {
      const s = Math.round(35 * factor);
      if (s > bestScore) {
        bestScore = s;
        reason = isSynonym ? `关联要点 · ${cand}` : `命中导语/要点`;
      }
      matchedTerms.push(cand);
    }
  }

  return { score: bestScore, reason, matchedTerms };
}

function filterAndScoreEpisodes() {
  const tokens = queryText
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const results = [];

  for (const ep of indexData.episodes || []) {
    if (activeDomain !== 'all' && !(ep.domains || []).includes(activeDomain)) continue;
    if (activeShow !== 'all' && ep.showId !== activeShow) continue;

    const st = getEpState(ep.id);
    if (activeStatus === 'want' && !st.want) continue;
    if (activeStatus === 'listened' && !st.listened) continue;

    if (tokens.length === 0) {
      results.push({ ep, score: 0, reasons: [], highlightTerms: [] });
      continue;
    }

    let totalScore = 0;
    const reasons = [];
    const highlightTerms = [...tokens];
    let allMatched = true;

    for (const token of tokens) {
      const hit = scoreEpisodeForToken(ep, token);
      if (hit.score <= 0) {
        allMatched = false;
        break;
      }
      totalScore += hit.score;
      if (hit.reason && !reasons.includes(hit.reason)) {
        reasons.push(hit.reason);
      }
      highlightTerms.push(...hit.matchedTerms);
    }

    if (allMatched) {
      results.push({ ep, score: totalScore, reasons, highlightTerms });
    }
  }

  if (tokens.length > 0) {
    results.sort((a, b) => b.score - a.score || (b.ep.date || '').localeCompare(a.ep.date || ''));
  } else {
    results.sort((a, b) => (b.ep.date || '').localeCompare(a.ep.date || ''));
  }

  return results;
}

function computeRelatedEpisodes(targetEp) {
  const targetTags = new Set(targetEp.tags || []);
  const targetEntities = new Set(targetEp.entities || []);
  const targetGuests = new Set(targetEp.guests || []);

  const scored = [];
  for (const cand of indexData.episodes || []) {
    if (cand.id === targetEp.id) continue;
    let score = 0;
    const shared = [];

    for (const g of cand.guests || []) {
      if (targetGuests.has(g)) {
        score += 5;
        shared.push(g);
      }
    }
    for (const ent of cand.entities || []) {
      if (targetEntities.has(ent)) {
        score += 4;
        shared.push(ent);
      }
    }
    for (const tag of cand.tags || []) {
      if (targetTags.has(tag)) {
        score += 3;
        shared.push(`#${tag}`);
      }
    }
    if (targetEp.era && cand.era === targetEp.era) {
      score += 2;
    }
    if (score > 0 && cand.showId !== targetEp.showId) {
      score += 1;
    }

    if (score > 0) {
      scored.push({ ep: cand, score, shared: Array.from(new Set(shared)).slice(0, 3) });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 3);
}

// ==================== URL 同步 ====================
function readUrlParams() {
  const params = new URLSearchParams(window.location.search);
  const q = params.get('q');
  const view = params.get('view');
  const domain = params.get('domain');
  const show = params.get('show');

  if (q !== null) queryText = q;
  if (view === 'search' || view === 'timeline' || view === 'guests') activeView = view;
  if (domain) activeDomain = domain;
  if (show) activeShow = show;
}

function syncUrlParams() {
  const params = new URLSearchParams();
  if (queryText.trim()) params.set('q', queryText.trim());
  if (activeView !== 'search') params.set('view', activeView);
  if (activeDomain !== 'all') params.set('domain', activeDomain);
  if (activeShow !== 'all') params.set('show', activeShow);

  const qs = params.toString();
  const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
  try {
    history.replaceState(null, '', nextUrl);
  } catch (_) {}
}

// ==================== UI 渲染 ====================
function updateStatusCounts() {
  const eps = indexData.episodes || [];
  let wantCount = 0;
  let doneCount = 0;
  for (const ep of eps) {
    const st = getEpState(ep.id);
    if (st.want) wantCount += 1;
    if (st.listened) doneCount += 1;
  }

  const buttons = Array.from(statusFilterGroup.querySelectorAll('[data-status]'));
  buttons.forEach((btn) => {
    const st = btn.dataset.status;
    btn.classList.toggle('active', st === activeStatus);
    if (st === 'all') btn.textContent = `全部 (${eps.length})`;
    if (st === 'want') btn.textContent = `★ 想听 (${wantCount})`;
    if (st === 'listened') btn.textContent = `✓ 已听 (${doneCount})`;
  });
}

function renderFilterChips() {
  const eps = indexData.episodes || [];
  const domains = Array.from(new Set(eps.flatMap((e) => e.domains || [])));

  domainChipsEl.innerHTML = [
    `<span class="podcast-filter-label">领域:</span>`,
    `<button type="button" class="podcast-chip ${activeDomain === 'all' ? 'active' : ''}" data-domain="all">全部领域</button>`,
    ...domains.map(
      (d) =>
        `<button type="button" class="podcast-chip ${activeDomain === d ? 'active' : ''}" data-domain="${escapeHtml(d)}">${escapeHtml(d)}</button>`
    ),
  ].join('');

  const shows = indexData.shows || [];
  showChipsEl.innerHTML = [
    `<span class="podcast-filter-label">节目:</span>`,
    `<button type="button" class="podcast-chip ${activeShow === 'all' ? 'active' : ''}" data-show="all">全部节目 (${shows.length})</button>`,
    ...shows.map((s) => {
      const count = eps.filter((e) => e.showId === s.id).length;
      return `<button type="button" class="podcast-chip ${activeShow === s.id ? 'active' : ''}" data-show="${escapeHtml(s.id)}">${escapeHtml(s.name)} (${count})</button>`;
    }),
  ].join('');
}

function renderEpisodeCard(item) {
  const { ep, reasons, highlightTerms } = item;
  const st = getEpState(ep.id);
  const showMeta = showMap.get(ep.showId);
  const accent = showMeta?.accent || '#818cf8';
  const guestsText = (ep.guests || []).length > 0 ? `嘉宾：${ep.guests.join('、')}` : `主播：${ep.host}`;

  const reasonsHtml =
    reasons.length > 0
      ? `<div class="match-reasons">${reasons
          .slice(0, 2)
          .map((r) => `<span class="match-badge">✓ ${escapeHtml(r)}</span>`)
          .join('')}</div>`
      : '';

  const tagsHtml = (ep.tags || [])
    .slice(0, 6)
    .map(
      (tag) =>
        `<button type="button" class="ep-tag-btn" data-filter-term="${escapeHtml(tag)}">#${highlightText(tag, highlightTerms)}</button>`
    )
    .join('');

  const entitiesHtml = (ep.entities || [])
    .slice(0, 3)
    .map(
      (ent) =>
        `<button type="button" class="ep-tag-btn entity" data-filter-term="${escapeHtml(ent)}">@${highlightText(ent, highlightTerms)}</button>`
    )
    .join('');

  return `
    <article class="ep-card ${st.listened ? 'is-listened' : ''}" data-ep-id="${escapeHtml(ep.id)}" tabindex="0">
      <div class="ep-top-row">
        <div class="ep-meta-left">
          <span class="show-pill" style="color:${escapeHtml(accent)};border-color:${escapeHtml(accent)}44;background:${escapeHtml(accent)}16;">
            ${escapeHtml(ep.show)}
          </span>
          <span class="ep-meta-text">${escapeHtml(ep.ep)} · ${escapeHtml(ep.date)} · ${escapeHtml(ep.duration)}</span>
          <span class="ep-meta-text">· ${highlightText(guestsText, highlightTerms)}</span>
        </div>
        ${reasonsHtml}
      </div>

      <h3 class="ep-title">${highlightText(ep.title, highlightTerms)}</h3>
      <p class="ep-summary">${highlightText(ep.summary, highlightTerms)}</p>

      <div class="ep-bottom-row">
        <div class="ep-tags">
          ${tagsHtml}
          ${entitiesHtml}
        </div>
        <div class="ep-actions">
          <button type="button" class="ep-action-btn ${st.want ? 'want-active' : ''}" data-toggle-want="${escapeHtml(ep.id)}">
            ${st.want ? '★ 已入想听' : '☆ 想听'}
          </button>
          <button type="button" class="ep-action-btn ${st.listened ? 'done-active' : ''}" data-toggle-done="${escapeHtml(ep.id)}">
            ${st.listened ? '✓ 已听' : '○ 标记已听'}
          </button>
          <button type="button" class="ep-action-btn" data-copy-query="${escapeHtml(ep.searchQuery || `${ep.show} ${ep.title}`)}">
            复制小宇宙词
          </button>
          <button type="button" class="ep-action-btn" data-open-ep="${escapeHtml(ep.id)}">详情 →</button>
        </div>
      </div>
    </article>
  `;
}

function renderSearchView(results) {
  if (results.length === 0) {
    return `
      <div class="card" style="text-align:center;padding:42px 20px;">
        <div style="font-size:15px;font-weight:600;margin-bottom:8px;">没有找到匹配的播客单集</div>
        <div style="font-size:13px;color:var(--text-secondary);margin-bottom:16px;">
          可以尝试清空筛选条件，或点击上方「试试搜」里的关键词（如 北周、南北朝、两汉、明朝、电影）。
        </div>
        <button type="button" class="btn btn-sm btn-primary" id="btnResetAllFilters">重置全部检索条件</button>
      </div>
    `;
  }

  const visible = results.slice(0, visibleCount);
  const remaining = results.length - visible.length;

  return `
    <div class="podcast-list">${visible.map(renderEpisodeCard).join('')}</div>
    ${
      remaining > 0
        ? `<div style="text-align:center;margin-top:16px;"><button type="button" class="btn btn-sm" id="btnLoadMore">显示更多（还剩 ${remaining} 期）</button></div>`
        : ''
    }
  `;
}

function renderTimelineView(results) {
  const eras = indexData.eras || [];
  const withEra = results.filter((r) => r.ep.era);

  if (withEra.length === 0) {
    return `
      <div class="card" style="text-align:center;padding:40px 20px;">
        <div style="font-size:14px;color:var(--text-secondary);">当前筛选下暂无对应历史时代轴的单集（可切回「主题检索」或清空领域筛选）。</div>
      </div>
    `;
  }

  const orderedEras = eras.filter((era) => withEra.some((r) => r.ep.era === era));
  const extraEras = Array.from(new Set(withEra.map((r) => r.ep.era))).filter(
    (e) => !orderedEras.includes(e)
  );
  const allEras = [...orderedEras, ...extraEras];
  const expandedCount = allEras.filter((era) => expandedEras.has(era)).length;
  const allExpanded = allEras.length > 0 && expandedCount === allEras.length;

  return `
    <div class="guests-toolbar">
      <div class="guests-toolbar-info">
        共 ${allEras.length} 个时代 · ${withEra.length} 期单集 · 已展开 ${expandedCount} 个
      </div>
      <div class="guests-toolbar-actions">
        <button type="button" class="btn btn-sm" id="btnExpandAllEras" ${allExpanded ? 'disabled' : ''}>全部展开</button>
        <button type="button" class="btn btn-sm" id="btnCollapseAllEras" ${expandedEras.size === 0 ? 'disabled' : ''}>全部收起</button>
      </div>
    </div>
    <div class="era-jump-bar" aria-label="朝代快速跳转">
      ${allEras
        .map((era) => {
          const count = withEra.filter((r) => r.ep.era === era).length;
          return `<button type="button" class="podcast-chip ${expandedEras.has(era) ? 'active' : ''}" data-jump-era="${escapeHtml(era)}">${escapeHtml(era)} (${count})</button>`;
        })
        .join('')}
    </div>
    <div class="timeline-section">
      ${allEras
        .map((era) => {
          const items = withEra.filter((r) => r.ep.era === era);
          const isExpanded = expandedEras.has(era);
          const isFullExpanded = fullExpandedEras.has(era);
          const shown = isFullExpanded ? items : items.slice(0, ERA_PREVIEW_LIMIT);
          const extraCount = items.length - ERA_PREVIEW_LIMIT;

          const showNames = Array.from(new Set(items.map((r) => r.ep.show).filter(Boolean)));
          const tagCounts = new Map();
          for (const r of items) {
            for (const t of r.ep.tags || []) {
              tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
            }
          }
          const topTags = Array.from(tagCounts.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 4)
            .map(([t]) => `#${t}`);
          const previewText = [`节目：${showNames.slice(0, 4).join('、')}${showNames.length > 4 ? '等' : ''}`];
          if (topTags.length > 0) previewText.push(`热词：${topTags.join(' ')}`);

          return `
            <section class="era-band ${isExpanded ? 'is-expanded' : ''}" data-era-section="${escapeHtml(era)}">
              <div class="era-band-head">
                <button
                  type="button"
                  class="era-band-toggle"
                  data-toggle-era="${escapeHtml(era)}"
                  aria-expanded="${isExpanded ? 'true' : 'false'}"
                >
                  <h2 class="era-title">
                    <span class="era-chevron" aria-hidden="true">▸</span>
                    <span>🕰 ${escapeHtml(era)}</span>
                    <span class="tag">${items.length} 期</span>
                  </h2>
                  <div class="era-meta-preview">${escapeHtml(previewText.join(' · '))}</div>
                </button>
                <button type="button" class="podcast-chip" style="flex-shrink:0;" data-filter-term="${escapeHtml(era)}">按「${escapeHtml(era)}」检索 →</button>
              </div>
              ${
                isExpanded
                  ? `
                    <div class="era-body">
                      <div class="podcast-list">
                        ${shown.map(renderEpisodeCard).join('')}
                      </div>
                      <div class="era-body-actions">
                        ${
                          extraCount > 0
                            ? `<button type="button" class="btn btn-sm" data-toggle-era-full="${escapeHtml(era)}">${
                                isFullExpanded
                                  ? `收起至前 ${ERA_PREVIEW_LIMIT} 期 ▴`
                                  : `展开其余 ${extraCount} 期 ▾`
                              }</button>`
                            : ''
                        }
                        <button type="button" class="btn btn-sm" data-filter-term="${escapeHtml(era)}">在主题检索中查看全部 ${items.length} 期 →</button>
                      </div>
                    </div>
                  `
                  : ''
              }
            </section>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderGuestsView(results) {
  const guestMap = new Map();
  for (const item of results) {
    for (const g of item.ep.guests || []) {
      if (!guestMap.has(g)) guestMap.set(g, []);
      guestMap.get(g).push(item.ep);
    }
  }

  if (guestMap.size === 0) {
    return `
      <div class="card" style="text-align:center;padding:40px 20px;">
        <div style="font-size:14px;color:var(--text-secondary);">当前筛选条件下暂无带嘉宾条目的单集（可重置筛选查看全部学者/作者嘉宾）。</div>
      </div>
    `;
  }

  const allEntries = Array.from(guestMap.entries()).sort(
    (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'zh-CN')
  );
  const multiGuestCount = allEntries.filter(([, eps]) => eps.length >= 2).length;
  const entries = onlyMultiEpGuests ? allEntries.filter(([, eps]) => eps.length >= 2) : allEntries;

  if (entries.length === 0) {
    return `
      <div class="guests-toolbar">
        <div class="guests-toolbar-info">当前筛选下暂无出现 ≥2 期的常驻嘉宾（共 ${allEntries.length} 位单期嘉宾）</div>
        <div class="guests-toolbar-actions">
          <button type="button" class="btn btn-sm btn-primary" id="btnToggleMultiGuests">查看全部 ${allEntries.length} 位嘉宾</button>
        </div>
      </div>
    `;
  }

  const visibleEntries = entries.slice(0, visibleCount);
  const remaining = entries.length - visibleEntries.length;
  const expandedVisibleCount = visibleEntries.filter(([g]) => expandedGuests.has(g)).length;
  const allVisibleExpanded = visibleEntries.length > 0 && expandedVisibleCount === visibleEntries.length;

  return `
    <div class="guests-toolbar">
      <div class="guests-toolbar-info">
        共 ${entries.length} 位嘉宾${onlyMultiEpGuests ? '（仅常驻）' : ''} · 当前显示 ${visibleEntries.length} 位 · 已展开 ${expandedVisibleCount} 位
      </div>
      <div class="guests-toolbar-actions">
        <button type="button" class="btn btn-sm ${onlyMultiEpGuests ? 'btn-primary' : ''}" id="btnToggleMultiGuests">
          ★ 仅看常驻 (≥2期 · ${multiGuestCount})
        </button>
        <button type="button" class="btn btn-sm" id="btnExpandAllGuests" ${allVisibleExpanded ? 'disabled' : ''}>展开当前页</button>
        <button type="button" class="btn btn-sm" id="btnCollapseAllGuests" ${expandedGuests.size === 0 ? 'disabled' : ''}>全部收起</button>
      </div>
    </div>
    <div class="guest-grid">
      ${visibleEntries
        .map(([guest, eps]) => {
          const isExpanded = expandedGuests.has(guest);
          const isFullExpanded = fullExpandedGuests.has(guest);
          const shows = Array.from(new Set(eps.map((e) => e.show).filter(Boolean)));
          const books = Array.from(new Set(eps.flatMap((e) => e.books || [])));
          const metaParts = [`节目：${shows.join('、')}`];
          if (books.length > 0) metaParts.push(`著作：${books.join(' / ')}`);
          const shownEps = isFullExpanded ? eps : eps.slice(0, GUEST_PREVIEW_LIMIT);
          const extraCount = eps.length - GUEST_PREVIEW_LIMIT;

          return `
            <section class="guest-card ${isExpanded ? 'is-expanded' : ''}">
              <button
                type="button"
                class="guest-card-toggle"
                data-toggle-guest="${escapeHtml(guest)}"
                aria-expanded="${isExpanded ? 'true' : 'false'}"
              >
                <div class="guest-head-row">
                  <div class="guest-name-wrap">
                    <span class="guest-chevron" aria-hidden="true">▸</span>
                    <h3 style="margin:0;font-size:15.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">👤 ${escapeHtml(guest)}</h3>
                  </div>
                  <span class="podcast-chip" style="pointer-events:none;flex-shrink:0;">${eps.length} 期</span>
                </div>
                <div class="guest-meta-line">${escapeHtml(metaParts.join(' · '))}</div>
              </button>
              ${
                isExpanded
                  ? `
                    <div class="guest-body">
                      ${
                        books.length > 0
                          ? `<div style="font-size:12px;color:var(--text-muted);line-height:1.5;">关联著作：${escapeHtml(books.join(' / '))}</div>`
                          : ''
                      }
                      ${shownEps
                        .map(
                          (ep) => `
                            <button type="button" class="guest-ep-item" data-open-ep="${escapeHtml(ep.id)}">
                              <div style="font-family:var(--font-mono);font-size:11px;color:var(--text-muted);margin-bottom:3px;">
                                ${escapeHtml(ep.show)} · ${escapeHtml(ep.ep)} · ${escapeHtml(ep.date)}
                              </div>
                              <div style="font-size:13px;font-weight:500;color:var(--text);line-height:1.45;">
                                ${escapeHtml(ep.title)}
                              </div>
                            </button>
                          `
                        )
                        .join('')}
                      <div class="guest-body-actions">
                        ${
                          extraCount > 0
                            ? `<button type="button" class="btn btn-sm" data-toggle-guest-full="${escapeHtml(guest)}">${
                                isFullExpanded
                                  ? `收起至最近 ${GUEST_PREVIEW_LIMIT} 期 ▴`
                                  : `展开其余 ${extraCount} 期 ▾`
                              }</button>`
                            : '<span></span>'
                        }
                        <button type="button" class="podcast-chip" data-filter-term="${escapeHtml(guest)}">🔍 主题检索全部 ${eps.length} 期 →</button>
                      </div>
                    </div>
                  `
                  : ''
              }
            </section>
          `;
        })
        .join('')}
    </div>
    ${
      remaining > 0
        ? `<div style="text-align:center;margin-top:16px;"><button type="button" class="btn btn-sm" id="btnLoadMore">显示更多嘉宾（还剩 ${remaining} 位）</button></div>`
        : ''
    }
  `;
}

function render() {
  btnClearSearch.classList.toggle('visible', queryText.trim().length > 0);

  viewTabs.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === activeView);
  });

  exampleBtns.forEach((btn) => {
    btn.classList.toggle(
      'active',
      queryText.trim().toLowerCase() === (btn.dataset.example || '').toLowerCase()
    );
  });

  renderFilterChips();
  updateStatusCounts();

  const results = filterAndScoreEpisodes();
  const totalCount = (indexData.episodes || []).length;
  const showCount = (indexData.shows || []).length;
  statsPill.textContent = queryText.trim()
    ? `命中 ${results.length} / ${totalCount} 期`
    : `已索引 ${showCount} 档节目 · ${totalCount} 期单集`;

  if (activeView === 'timeline') {
    contentEl.innerHTML = renderTimelineView(results);
  } else if (activeView === 'guests') {
    contentEl.innerHTML = renderGuestsView(results);
  } else {
    contentEl.innerHTML = renderSearchView(results);
  }

  syncUrlParams();
}

// ==================== 详情抽屉 ====================
function openDrawer(epId) {
  flushDrawerNote();
  const ep = (indexData.episodes || []).find((item) => item.id === epId);
  if (!ep) return;
  activeDrawerEpId = ep.id;

  const showMeta = showMap.get(ep.showId);
  const accent = showMeta?.accent || '#818cf8';
  const st = getEpState(ep.id);
  const related = computeRelatedEpisodes(ep);

  drawerShowBadge.textContent = ep.show;
  drawerShowBadge.style.color = accent;
  drawerShowBadge.style.borderColor = `${accent}44`;
  drawerShowBadge.style.background = `${accent}16`;
  drawerMetaText.textContent = `${ep.ep} · ${ep.date} · ${ep.duration}`;

  const guestsLine = (ep.guests || []).length > 0 ? ep.guests.join('、') : '单口 / 主播对谈';
  const booksLine = (ep.books || []).length > 0 ? ep.books.join('、') : '';
  const safeXyz = isSafeHttpUrl(ep.showXyzUrl) ? ep.showXyzUrl : '';
  const appleLink = resolveCnApplePodcastLink(ep.appleUrl, showMeta);
  const queryToCopy = ep.searchQuery || `${ep.show} ${ep.title}`;

  drawerBody.innerHTML = `
    <h2 style="margin:0 0 8px;font-size:20px;line-height:1.45;">${escapeHtml(ep.title)}</h2>
    <div style="display:flex;flex-wrap:wrap;gap:10px;font-family:var(--font-mono);font-size:12px;color:var(--text-muted);margin-bottom:16px;">
      <span>主播：${escapeHtml(ep.host)}</span>
      <span>· 嘉宾：${escapeHtml(guestsLine)}</span>
      ${ep.era ? `<span>· 时代：${escapeHtml(ep.era)}</span>` : ''}
      ${booksLine ? `<span>· 相关书目：${escapeHtml(booksLine)}</span>` : ''}
    </div>

    <div class="drawer-summary-box">${escapeHtml(ep.summary)}</div>

    <div class="drawer-section-label">核心脉络与要点</div>
    <ul class="drawer-bullets">
      ${(ep.highlights || []).map((b) => `<li>${escapeHtml(b)}</li>`).join('')}
    </ul>

    <div class="drawer-section-label">上位概念标签（点击按该标签跨节目检索）</div>
    <div class="ep-tags" style="margin-bottom:14px;">
      ${(ep.tags || [])
        .map(
          (t) =>
            `<button type="button" class="ep-tag-btn" data-drawer-filter="${escapeHtml(t)}">#${escapeHtml(t)}</button>`
        )
        .join('')}
    </div>

    <div class="drawer-section-label">关键人物 / 制度 / 地理实体</div>
    <div class="ep-tags" style="margin-bottom:16px;">
      ${(ep.entities || [])
        .map(
          (ent) =>
            `<button type="button" class="ep-tag-btn entity" data-drawer-filter="${escapeHtml(ent)}">@${escapeHtml(ent)}</button>`
        )
        .join('')}
    </div>

    <div class="drawer-section-label">本机听后随记（自动保存）</div>
    <textarea
      class="drawer-note-input"
      id="drawerNoteInput"
      placeholder="记一句节目里击中你的观点、书名或延伸线索（仅保存于当前浏览器 localStorage）..."
    >${escapeHtml(st.note || '')}</textarea>

    ${
      related.length > 0
        ? `
          <div class="drawer-section-label">听完这期还能听（跨节目关联推荐）</div>
          <div class="related-list">
            ${related
              .map(
                (r) => `
                  <button type="button" class="related-item" data-open-ep="${escapeHtml(r.ep.id)}">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:3px;">
                      <span style="font-family:var(--font-mono);font-size:11px;color:var(--text-muted);">
                        ${escapeHtml(r.ep.show)} · ${escapeHtml(r.ep.ep)}
                      </span>
                      <span style="font-family:var(--font-mono);font-size:11px;color:#a5b4fc;">
                        共同线索：${escapeHtml(r.shared.join(' / '))}
                      </span>
                    </div>
                    <div style="font-size:13.5px;font-weight:500;color:var(--text);">${escapeHtml(r.ep.title)}</div>
                  </button>
                `
              )
              .join('')}
          </div>
        `
        : ''
    }

    <div class="drawer-footer-actions">
      <div style="display:flex;align-items:center;flex-wrap:wrap;gap:8px;">
        <button type="button" class="btn btn-sm ${st.want ? 'btn-primary' : ''}" id="drawerWantBtn">
          ${st.want ? '★ 已加入想听' : '☆ 加入想听'}
        </button>
        <button type="button" class="btn btn-sm" id="drawerDoneBtn">
          ${st.listened ? '✓ 已标为已听' : '○ 标记已听'}
        </button>
      </div>
      <div style="display:flex;align-items:center;flex-wrap:wrap;gap:8px;">
        <button type="button" class="btn btn-sm btn-primary" id="drawerCopyBtn" data-copy-query="${escapeHtml(queryToCopy)}">
          📋 复制小宇宙搜词
        </button>
        ${
          safeXyz
            ? `<a class="btn btn-sm" href="${escapeHtml(safeXyz)}" target="_blank" rel="noopener noreferrer">小宇宙节目页 ↗</a>`
            : ''
        }
        ${
          appleLink.url
            ? `<a class="btn btn-sm" href="${escapeHtml(appleLink.url)}" target="_blank" rel="noopener noreferrer">${
                appleLink.isShowFallback ? 'Apple Podcasts 节目页 ↗' : 'Apple Podcasts 国区 ↗'
              }</a>`
            : ''
        }
      </div>
    </div>
  `;

  drawerBackdrop.classList.add('open');
  document.body.style.overflow = 'hidden';

  const noteEl = document.getElementById('drawerNoteInput');
  noteEl.addEventListener('input', () => {
    clearTimeout(drawerNoteTimer);
    const val = noteEl.value;
    drawerNoteTimer = setTimeout(() => {
      drawerNoteTimer = null;
      patchEpState(ep.id, { note: val });
    }, 240);
  });
  noteEl.addEventListener('blur', flushDrawerNote);

  document.getElementById('drawerWantBtn').addEventListener('click', () => {
    flushDrawerNote();
    const cur = getEpState(ep.id);
    patchEpState(ep.id, { want: !cur.want });
    openDrawer(ep.id);
    render();
  });

  document.getElementById('drawerDoneBtn').addEventListener('click', () => {
    flushDrawerNote();
    const cur = getEpState(ep.id);
    patchEpState(ep.id, { listened: !cur.listened });
    openDrawer(ep.id);
    render();
  });

  const copyBtn = document.getElementById('drawerCopyBtn');
  copyBtn.addEventListener('click', async () => {
    const ok = await copyText(queryToCopy);
    copyBtn.textContent = ok ? `✓ 已复制「${queryToCopy}」` : '复制失败';
    setTimeout(() => {
      copyBtn.textContent = '📋 复制小宇宙搜词';
    }, 1800);
  });
}

function closeDrawer() {
  flushDrawerNote();
  activeDrawerEpId = null;
  drawerBackdrop.classList.remove('open');
  document.body.style.overflow = '';
}

// ==================== 事件绑定 ====================
searchInput.addEventListener('input', () => {
  queryText = searchInput.value;
  visibleCount = PAGE_SIZE;
  render();
});

btnClearSearch.addEventListener('click', () => {
  queryText = '';
  searchInput.value = '';
  visibleCount = PAGE_SIZE;
  searchInput.focus();
  render();
});

exampleBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    queryText = btn.dataset.example || '';
    searchInput.value = queryText;
    activeView = 'search';
    visibleCount = PAGE_SIZE;
    render();
  });
});

viewTabs.forEach((btn) => {
  btn.addEventListener('click', () => {
    const nextView = btn.dataset.view || 'search';
    if (activeView === 'guests' && nextView !== 'guests') {
      expandedGuests.clear();
      fullExpandedGuests.clear();
    }
    if (activeView === 'timeline' && nextView !== 'timeline') {
      expandedEras.clear();
      fullExpandedEras.clear();
    }
    activeView = nextView;
    visibleCount = PAGE_SIZE;
    render();
  });
});

statusFilterGroup.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-status]');
  if (!btn) return;
  activeStatus = btn.dataset.status || 'all';
  visibleCount = PAGE_SIZE;
  render();
});

domainChipsEl.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-domain]');
  if (!btn) return;
  activeDomain = btn.dataset.domain || 'all';
  visibleCount = PAGE_SIZE;
  render();
});

showChipsEl.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-show]');
  if (!btn) return;
  activeShow = btn.dataset.show || 'all';
  visibleCount = PAGE_SIZE;
  render();
});

contentEl.addEventListener('click', async (e) => {
  const loadMoreBtn = e.target.closest('#btnLoadMore');
  if (loadMoreBtn) {
    visibleCount += PAGE_SIZE;
    render();
    return;
  }

  const resetBtn = e.target.closest('#btnResetAllFilters');
  if (resetBtn) {
    queryText = '';
    searchInput.value = '';
    activeDomain = 'all';
    activeShow = 'all';
    activeStatus = 'all';
    activeView = 'search';
    visibleCount = PAGE_SIZE;
    onlyMultiEpGuests = false;
    expandedGuests.clear();
    fullExpandedGuests.clear();
    expandedEras.clear();
    fullExpandedEras.clear();
    render();
    return;
  }

  const expandAllErasBtn = e.target.closest('#btnExpandAllEras');
  if (expandAllErasBtn) {
    contentEl.querySelectorAll('[data-toggle-era]').forEach((btn) => {
      const era = btn.dataset.toggleEra;
      if (era) expandedEras.add(era);
    });
    render();
    return;
  }

  const collapseAllErasBtn = e.target.closest('#btnCollapseAllEras');
  if (collapseAllErasBtn) {
    expandedEras.clear();
    fullExpandedEras.clear();
    render();
    return;
  }

  const jumpEraBtn = e.target.closest('[data-jump-era]');
  if (jumpEraBtn) {
    const era = jumpEraBtn.dataset.jumpEra;
    if (era) {
      expandedEras.add(era);
      render();
      const target = contentEl.querySelector(`[data-era-section="${CSS.escape(era)}"]`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    return;
  }

  const toggleEraFullBtn = e.target.closest('[data-toggle-era-full]');
  if (toggleEraFullBtn) {
    e.stopPropagation();
    const era = toggleEraFullBtn.dataset.toggleEraFull;
    if (era) {
      if (fullExpandedEras.has(era)) {
        fullExpandedEras.delete(era);
      } else {
        expandedEras.add(era);
        fullExpandedEras.add(era);
      }
      render();
    }
    return;
  }

  const toggleEraBtn = e.target.closest('[data-toggle-era]');
  if (toggleEraBtn) {
    e.stopPropagation();
    const era = toggleEraBtn.dataset.toggleEra;
    if (era) {
      if (expandedEras.has(era)) {
        expandedEras.delete(era);
        fullExpandedEras.delete(era);
      } else {
        expandedEras.add(era);
      }
      render();
    }
    return;
  }

  const toggleMultiGuestsBtn = e.target.closest('#btnToggleMultiGuests');
  if (toggleMultiGuestsBtn) {
    onlyMultiEpGuests = !onlyMultiEpGuests;
    visibleCount = PAGE_SIZE;
    render();
    return;
  }

  const expandAllBtn = e.target.closest('#btnExpandAllGuests');
  if (expandAllBtn) {
    contentEl.querySelectorAll('[data-toggle-guest]').forEach((btn) => {
      const g = btn.dataset.toggleGuest;
      if (g) expandedGuests.add(g);
    });
    render();
    return;
  }

  const collapseAllBtn = e.target.closest('#btnCollapseAllGuests');
  if (collapseAllBtn) {
    expandedGuests.clear();
    fullExpandedGuests.clear();
    render();
    return;
  }

  const toggleGuestFullBtn = e.target.closest('[data-toggle-guest-full]');
  if (toggleGuestFullBtn) {
    e.stopPropagation();
    const guest = toggleGuestFullBtn.dataset.toggleGuestFull;
    if (guest) {
      if (fullExpandedGuests.has(guest)) {
        fullExpandedGuests.delete(guest);
      } else {
        expandedGuests.add(guest);
        fullExpandedGuests.add(guest);
      }
      render();
    }
    return;
  }

  const toggleGuestBtn = e.target.closest('[data-toggle-guest]');
  if (toggleGuestBtn) {
    e.stopPropagation();
    const guest = toggleGuestBtn.dataset.toggleGuest;
    if (guest) {
      if (expandedGuests.has(guest)) {
        expandedGuests.delete(guest);
        fullExpandedGuests.delete(guest);
      } else {
        expandedGuests.add(guest);
      }
      render();
    }
    return;
  }

  const filterTermBtn = e.target.closest('[data-filter-term]');
  if (filterTermBtn) {
    e.stopPropagation();
    queryText = filterTermBtn.dataset.filterTerm || '';
    searchInput.value = queryText;
    activeView = 'search';
    visibleCount = PAGE_SIZE;
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }

  const wantBtn = e.target.closest('[data-toggle-want]');
  if (wantBtn) {
    e.stopPropagation();
    const id = wantBtn.dataset.toggleWant;
    const cur = getEpState(id);
    patchEpState(id, { want: !cur.want });
    render();
    return;
  }

  const doneBtn = e.target.closest('[data-toggle-done]');
  if (doneBtn) {
    e.stopPropagation();
    const id = doneBtn.dataset.toggleDone;
    const cur = getEpState(id);
    patchEpState(id, { listened: !cur.listened });
    render();
    return;
  }

  const copyBtn = e.target.closest('[data-copy-query]');
  if (copyBtn) {
    e.stopPropagation();
    const q = copyBtn.dataset.copyQuery || '';
    const ok = await copyText(q);
    const oldText = copyBtn.textContent;
    copyBtn.textContent = ok ? '✓ 已复制搜词' : '复制失败';
    setTimeout(() => {
      copyBtn.textContent = oldText;
    }, 1400);
    return;
  }

  const openTrigger = e.target.closest('[data-open-ep]') || e.target.closest('[data-ep-id]');
  if (openTrigger) {
    const id = openTrigger.dataset.openEp || openTrigger.dataset.epId;
    if (id) openDrawer(id);
  }
});

contentEl.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.ep-card[data-ep-id]')) {
    e.preventDefault();
    const id = e.target.dataset.epId;
    if (id) openDrawer(id);
  }
});

drawerBody.addEventListener('click', (e) => {
  const filterBtn = e.target.closest('[data-drawer-filter]');
  if (filterBtn) {
    queryText = filterBtn.dataset.drawerFilter || '';
    searchInput.value = queryText;
    activeView = 'search';
    visibleCount = PAGE_SIZE;
    closeDrawer();
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }

  const relatedBtn = e.target.closest('[data-open-ep]');
  if (relatedBtn) {
    openDrawer(relatedBtn.dataset.openEp);
  }
});

btnCloseDrawer.addEventListener('click', closeDrawer);
drawerBackdrop.addEventListener('click', (e) => {
  if (e.target === drawerBackdrop) closeDrawer();
});

document.addEventListener('keydown', (e) => {
  const tag = (e.target?.tagName || '').toLowerCase();
  if (e.key === 'Escape') {
    if (drawerBackdrop.classList.contains('open')) {
      closeDrawer();
    } else if (document.activeElement === searchInput) {
      searchInput.blur();
    }
    return;
  }

  if (e.key === '/' && tag !== 'input' && tag !== 'textarea') {
    e.preventDefault();
    searchInput.focus();
    searchInput.select();
  }
});

// ==================== 初始化加载 ====================
async function init() {
  readUrlParams();
  searchInput.value = queryText;

  try {
    const res = await fetch('../data/podcast-index.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    indexData = await res.json();
    showMap = new Map((indexData.shows || []).map((s) => [s.id, s]));
    if (indexData.meta?.note && heroNote) {
      heroNote.textContent = indexData.meta.note;
    }
    render();
  } catch (err) {
    contentEl.innerHTML = `
      <div class="card" style="text-align:center;padding:40px 20px;">
        <div style="font-size:14px;color:#fda4af;margin-bottom:6px;">加载播客索引失败</div>
        <div style="font-family:var(--font-mono);font-size:12px;color:var(--text-muted);">${escapeHtml(err.message)}</div>
      </div>
    `;
  }
}

init();
