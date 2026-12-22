import {
  copyText,
  escapeHtml,
  fetchFilmPoster,
  formatCountdown,
  getDailyItemIndex,
  getShanghaiDate,
  startClock,
} from './common.js';

startClock(
  document.getElementById('clockDate'),
  document.getElementById('clockTime')
);

const FILM_NOTES_KEY = 'film_notes_v1';
const FILM_QUIZ_STATS_KEY = 'film_quiz_stats_v1';
const btnToday = document.getElementById('btnToday');
const btnToggleQuiz = document.getElementById('btnToggleQuiz');
const filmQuizPanel = document.getElementById('filmQuizPanel');
const filmQuizScore = document.getElementById('filmQuizScore');
const btnQuizHint = document.getElementById('btnQuizHint');
const btnQuizNext = document.getElementById('btnQuizNext');
const btnQuizClose = document.getElementById('btnQuizClose');
const quizPosterBox = document.getElementById('quizPosterBox');
const quizPosterMask = document.getElementById('quizPosterMask');
const quizPosterImg = document.getElementById('quizPosterImg');
const quizPaletteBars = document.getElementById('quizPaletteBars');
const quizQuoteClue = document.getElementById('quizQuoteClue');
const quizExtraHint = document.getElementById('quizExtraHint');
const quizOptions = document.getElementById('quizOptions');
const quizResultBar = document.getElementById('quizResultBar');
const btnWatched = document.getElementById('btnWatched');
const starBtns = Array.from(document.querySelectorAll('.star-btn'));
const filmNoteInput = document.getElementById('filmNoteInput');
const btnToggleShelf = document.getElementById('btnToggleShelf');
const filmShelfDrawer = document.getElementById('filmShelfDrawer');
const btnCloseFilmShelf = document.getElementById('btnCloseFilmShelf');
const filmShelfSearch = document.getElementById('filmShelfSearch');
const shelfGrid = document.getElementById('shelfGrid');
const paletteHint = document.getElementById('paletteHint');
const posterImage = document.getElementById('posterImage');

posterImage.addEventListener('load', () => {
  if (posterImage.getAttribute('src')) {
    posterImage.classList.add('loaded');
  }
});
posterImage.addEventListener('error', () => {
  posterImage.classList.remove('loaded');
});

let films = [];
let currentFilmIdx = 0;
let todayFilmIdx = 0;
let currentPosterUrl = '';
let shelfMode = 'recent';

function syncFilmUrl(film, idx) {
  if (!film) return;
  const nextUrl =
    idx === todayFilmIdx
      ? window.location.pathname
      : `${window.location.pathname}?film=${encodeURIComponent(film.id)}`;
  try {
    history.replaceState(null, '', nextUrl);
  } catch (_) {}
}

let quizOpen = false;
let quizRoundId = 0;
let quizTargetIdx = -1;
let quizAnswered = false;
let quizHintShown = false;
let recentQuizIds = [];
let quizStats = loadQuizStats();

function loadQuizStats() {
  try {
    const parsed = JSON.parse(localStorage.getItem(FILM_QUIZ_STATS_KEY) || '{}');
    return {
      correct: Number(parsed.correct) || 0,
      total: Number(parsed.total) || 0,
      streak: Number(parsed.streak) || 0,
      bestStreak: Number(parsed.bestStreak) || 0,
    };
  } catch (_) {
    return { correct: 0, total: 0, streak: 0, bestStreak: 0 };
  }
}

function saveQuizStats() {
  try {
    localStorage.setItem(FILM_QUIZ_STATS_KEY, JSON.stringify(quizStats));
  } catch (_) {}
}

function updateQuizScoreBadge() {
  if (!filmQuizScore) return;
  const bestText = quizStats.bestStreak > 0 ? ` · 最高 ${quizStats.bestStreak}` : '';
  const streakIcon = quizStats.streak >= 2 ? '🔥 ' : '';
  filmQuizScore.textContent = `答对 ${quizStats.correct} / ${quizStats.total} · 连胜 ${streakIcon}${quizStats.streak}${bestText}`;
}

function pickQuizRound() {
  if (films.length < 4) return;
  quizRoundId += 1;
  quizAnswered = false;
  quizHintShown = false;

  const candidates = films
    .map((f, idx) => ({ f, idx }))
    .filter(({ f }) => !recentQuizIds.includes(f.id));
  const pool = candidates.length ? candidates : films.map((f, idx) => ({ f, idx }));
  const target = pool[Math.floor(Math.random() * pool.length)];
  quizTargetIdx = target.idx;

  recentQuizIds.push(target.f.id);
  if (recentQuizIds.length > Math.min(6, Math.max(1, films.length - 1))) {
    recentQuizIds.shift();
  }

  // 选 3 个干扰项
  const distractorPool = films.map((f, idx) => ({ f, idx })).filter(({ idx }) => idx !== quizTargetIdx);
  for (let i = distractorPool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [distractorPool[i], distractorPool[j]] = [distractorPool[j], distractorPool[i]];
  }
  const choices = [target, ...distractorPool.slice(0, 3)];
  for (let i = choices.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [choices[i], choices[j]] = [choices[j], choices[i]];
  }

  const film = target.f;
  const palette = (film.palette || ['#09090b', film.accentColor || '#6366f1', '#27272a', '#a1a1aa', '#fafafa']).slice(0, 5);

  // 重置盲盒海报（答完前绝不加载原海报 URL）
  quizPosterImg.classList.remove('revealed');
  quizPosterImg.removeAttribute('src');
  quizPosterMask.classList.remove('hidden');
  quizPosterMask.innerHTML = `
    <div class="quiz-mystery-q">?</div>
    <div style="font-family:var(--font-mono);font-size:11px;color:rgba(255,255,255,0.75);">答完揭晓电影海报</div>
  `;
  quizPosterBox.style.background = `
    radial-gradient(circle at 25% 20%, ${palette[2] || film.accentColor || '#6366f1'}66, transparent 60%),
    linear-gradient(155deg, ${palette[0] || '#09090b'} 0%, ${palette[1] || '#18181b'} 55%, ${palette[3] || palette[2] || '#6366f1'}55 100%)
  `;

  quizPaletteBars.innerHTML = palette
    .map(
      (hex) => `
        <div class="quiz-swatch-card">
          <div class="quiz-swatch-color" style="background:${escapeHtml(hex)};"></div>
          <div class="quiz-swatch-hex">${escapeHtml(hex)}</div>
        </div>
      `
    )
    .join('');

  quizQuoteClue.textContent = `“${film.quote}”`;
  quizExtraHint.style.display = 'none';
  quizExtraHint.textContent = `线索提示：${film.year} · ${film.country} · ${film.genre} · 导演 ${film.director}`;
  btnQuizHint.disabled = false;
  btnQuizHint.textContent = '💡 导演/年代提示';
  quizResultBar.style.display = 'none';
  quizResultBar.innerHTML = '';

  quizOptions.innerHTML = choices
    .map(
      ({ f, idx }) => `
        <button class="quiz-option-btn" data-choice-idx="${idx}">
          <div style="font-size:14px;font-weight:600;margin-bottom:2px;">${escapeHtml(f.title)}</div>
          <div style="font-family:var(--font-mono);font-size:11px;color:var(--text-muted);">${escapeHtml(f.originalTitle)}</div>
        </button>
      `
    )
    .join('');

  quizOptions.querySelectorAll('.quiz-option-btn').forEach((btn) => {
    btn.addEventListener('click', () => handleQuizChoice(Number(btn.dataset.choiceIdx)));
  });

  updateQuizScoreBadge();
}

async function handleQuizChoice(chosenIdx) {
  if (quizAnswered) return;
  quizAnswered = true;
  const round = quizRoundId;
  const targetFilm = films[quizTargetIdx];
  const isRight = chosenIdx === quizTargetIdx;

  quizStats.total += 1;
  if (isRight) {
    quizStats.correct += 1;
    quizStats.streak += 1;
    if (quizStats.streak > quizStats.bestStreak) {
      quizStats.bestStreak = quizStats.streak;
    }
  } else {
    quizStats.streak = 0;
  }
  saveQuizStats();
  updateQuizScoreBadge();

  quizOptions.querySelectorAll('.quiz-option-btn').forEach((btn) => {
    const idx = Number(btn.dataset.choiceIdx);
    btn.disabled = true;
    if (idx === quizTargetIdx) {
      btn.classList.add('correct');
    } else if (idx === chosenIdx) {
      btn.classList.add('wrong');
    }
  });

  btnQuizHint.disabled = true;
  quizResultBar.style.display = 'flex';
  quizResultBar.innerHTML = `
    <div>
      <strong style="color:${isRight ? '#6ee7b7' : '#fda4af'};">${isRight ? '✓ 猜对了！' : '✕ 差一点'}</strong>
      <span style="color:var(--text-secondary);margin-left:6px;">
        正确答案：《${escapeHtml(targetFilm.title)}》（${escapeHtml(targetFilm.director)} · ${escapeHtml(targetFilm.year)}）
      </span>
    </div>
    <div style="display:flex;gap:6px;">
      <button class="btn btn-sm" id="btnQuizOpenFilm">查看本片详情</button>
      <button class="btn btn-sm btn-primary" id="btnQuizAgain">下一题 →</button>
    </div>
  `;

  document.getElementById('btnQuizOpenFilm').addEventListener('click', () => {
    renderFilm(quizTargetIdx, '🎨 色盘猜片揭晓');
    closeFilmQuiz();
  });
  document.getElementById('btnQuizAgain').addEventListener('click', pickQuizRound);

  // 揭晓海报
  const posterUrl = await fetchFilmPoster(targetFilm);
  if (round !== quizRoundId || !quizOpen) return;
  if (posterUrl) {
    quizPosterImg.onload = () => {
      if (round !== quizRoundId) return;
      quizPosterImg.classList.add('revealed');
      quizPosterMask.classList.add('hidden');
    };
    quizPosterImg.onerror = () => {
      quizPosterMask.innerHTML = `<div style="font-weight:600;font-size:15px;">${escapeHtml(targetFilm.title)}</div><div style="font-family:var(--font-mono);font-size:11px;color:rgba(255,255,255,0.75);">${escapeHtml(targetFilm.year)}</div>`;
    };
    quizPosterImg.alt = `${targetFilm.title} 海报`;
    quizPosterImg.src = posterUrl;
  } else {
    quizPosterMask.innerHTML = `<div style="font-weight:600;font-size:15px;">${escapeHtml(targetFilm.title)}</div><div style="font-family:var(--font-mono);font-size:11px;color:rgba(255,255,255,0.75);">${escapeHtml(targetFilm.year)}</div>`;
  }
}

function openFilmQuiz() {
  if (films.length < 4) return;
  quizOpen = true;
  filmQuizPanel.style.display = 'block';
  btnToggleQuiz.classList.add('btn-primary');
  pickQuizRound();
  filmQuizPanel.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
}

function closeFilmQuiz() {
  quizOpen = false;
  quizRoundId += 1;
  filmQuizPanel.style.display = 'none';
  btnToggleQuiz.classList.remove('btn-primary');
}

function loadNotes() {
  try {
    return JSON.parse(localStorage.getItem(FILM_NOTES_KEY) || '{}');
  } catch (_) {
    return {};
  }
}

function saveFilmLog(filmId, patch) {
  const all = loadNotes();
  const prev = all[filmId] || { watched: false, rating: 0, note: '' };
  all[filmId] = { ...prev, ...patch };
  try {
    localStorage.setItem(FILM_NOTES_KEY, JSON.stringify(all));
  } catch (_) {}
}

function renderPersonalLog(film) {
  const log = loadNotes()[film.id] || { watched: false, rating: 0, note: '' };
  btnWatched.classList.toggle('active', Boolean(log.watched));
  btnWatched.textContent = log.watched ? '✓ 已看过' : '○ 标记看过';
  starBtns.forEach((btn) => {
    btn.classList.toggle('filled', Number(btn.dataset.star) <= (log.rating || 0));
  });
  filmNoteInput.value = log.note || '';
}

btnWatched.addEventListener('click', () => {
  const film = films[currentFilmIdx];
  if (!film) return;
  const cur = loadNotes()[film.id] || {};
  saveFilmLog(film.id, { watched: !cur.watched });
  renderPersonalLog(film);
  renderShelf();
});

starBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const film = films[currentFilmIdx];
    if (!film) return;
    const star = Number(btn.dataset.star);
    const cur = loadNotes()[film.id] || {};
    const next = cur.rating === star ? 0 : star;
    saveFilmLog(film.id, { rating: next, watched: next > 0 ? true : cur.watched });
    renderPersonalLog(film);
    renderShelf();
  });
});

let noteTimer;
function flushFilmNote() {
  const film = films[currentFilmIdx];
  if (!film) return;
  clearTimeout(noteTimer);
  saveFilmLog(film.id, { note: filmNoteInput.value.trim() });
}

filmNoteInput.addEventListener('input', () => {
  const film = films[currentFilmIdx];
  if (!film) return;
  const targetId = film.id;
  const value = filmNoteInput.value.trim();
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => {
    saveFilmLog(targetId, { note: value });
  }, 240);
});

filmNoteInput.addEventListener('blur', flushFilmNote);

async function renderFilm(idx, badgeText) {
  currentFilmIdx = idx;
  const film = films[idx];
  const accent = film.accentColor || '#6366f1';
  const palette = film.palette || ['#09090b', accent, '#27272a', '#a1a1aa', '#fafafa'];

  posterImage.classList.remove('loaded');
  posterImage.removeAttribute('src');
  currentPosterUrl = '';

  document.documentElement.style.setProperty('--film-accent', accent);
  document.getElementById('ambientGlow').style.background = `
    radial-gradient(ellipse 70% 50% at 30% 15%, ${accent}28, transparent 68%)
  `;

  const isToday = idx === todayFilmIdx;
  btnToday.style.display = isToday ? 'none' : 'inline-flex';
  document.getElementById('dayBadge').textContent =
    badgeText || (isToday ? `${getShanghaiDate(0).displayDate} · 今日一影` : '随机 / 历史佳片');

  const posterFrame = document.getElementById('posterFrame');
  posterFrame.style.background = `
    radial-gradient(circle at 25% 20%, ${palette[2] || accent}66, transparent 60%),
    linear-gradient(155deg, ${palette[0] || '#09090b'} 0%, ${palette[1] || '#18181b'} 55%, ${palette[2] || accent}44 100%)
  `;
  document.getElementById('posterKicker').textContent = `DAILY CINEMA · #${String(idx + 1).padStart(2, '0')}`;
  document.getElementById('posterTitle').textContent = film.title;
  document.getElementById('posterOriginal').textContent = film.originalTitle;
  document.getElementById('posterDirector').textContent = film.director;
  document.getElementById('posterYearRuntime').textContent = `${film.year} · ${film.runtime}`;

  document.getElementById('filmYear').textContent = film.year;
  document.getElementById('filmCountry').textContent = film.country;
  document.getElementById('filmRuntime').textContent = film.runtime;
  document.getElementById('filmGenre').textContent = film.genre;
  document.getElementById('filmRating').textContent = `★ ${film.rating}`;

  document.getElementById('filmTitle').textContent = film.title;
  document.getElementById('filmSub').textContent = `${film.originalTitle} · 导演 ${film.director}`;
  document.getElementById('filmQuote').textContent = `“${film.quote}”`;
  document.getElementById('filmReview').textContent = film.review;
  document.title = `${film.title} — 今日一影`;

  document.getElementById('filmTags').innerHTML = (film.tags || [])
    .map((t) => `<span class="tag">${escapeHtml(t)}</span>`)
    .join('');

  const paletteStrip = document.getElementById('paletteStrip');
  paletteStrip.innerHTML = palette
    .map(
      (hex) =>
        `<button class="palette-swatch-lg" style="background:${escapeHtml(hex)};" title="${escapeHtml(hex)}" data-hex="${escapeHtml(hex)}"></button>`
    )
    .join('');

  paletteStrip.querySelectorAll('.palette-swatch-lg').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const hex = btn.dataset.hex;
      const ok = await copyText(hex);
      paletteHint.textContent = ok ? `已复制 ${hex}` : hex;
      setTimeout(() => {
        paletteHint.textContent = '点击色块复制 HEX';
      }, 1500);
    });
  });

  const q = encodeURIComponent(`${film.title} ${film.year}`);
  const qOrig = encodeURIComponent(`${film.originalTitle} ${film.year}`);
  document.getElementById('filmLinks').innerHTML = `
    <a class="btn btn-sm" href="https://search.douban.com/movie/subject_search?search_text=${q}" target="_blank" rel="noopener noreferrer">豆瓣电影 ↗</a>
    <a class="btn btn-sm" href="https://www.imdb.com/find/?q=${qOrig}" target="_blank" rel="noopener noreferrer">IMDb ↗</a>
    <a class="btn btn-sm" href="https://letterboxd.com/search/${qOrig}/" target="_blank" rel="noopener noreferrer">Letterboxd ↗</a>
    <a class="btn btn-sm" href="https://search.bilibili.com/all?keyword=${q}" target="_blank" rel="noopener noreferrer">B站解说 ↗</a>
  `;

  renderPersonalLog(film);
  syncFilmUrl(film, idx);

  const posterUrl = await fetchFilmPoster(film);
  if (currentFilmIdx !== idx || !posterUrl) return;
  currentPosterUrl = posterUrl;
  posterImage.alt = `${film.title} 海报`;
  posterImage.src = posterUrl;
}

function openFilmShelfDrawer() {
  filmShelfDrawer.classList.add('open');
  document.body.style.overflow = 'hidden';
  btnToggleShelf.classList.add('btn-primary');
  renderShelf();
}

function closeFilmShelfDrawer() {
  filmShelfDrawer.classList.remove('open');
  document.body.style.overflow = '';
  btnToggleShelf.classList.remove('btn-primary');
}

function renderShelf() {
  const notes = loadNotes();
  const tabAll = document.getElementById('tabAllFilms');
  if (tabAll) tabAll.textContent = `全部片库 (${films.length})`;

  let items = [];
  if (shelfMode === 'recent') {
    for (let offset = 0; offset >= -6; offset--) {
      const sh = getShanghaiDate(offset);
      const idx = getDailyItemIndex(films.length, offset, 7);
      items.push({
        idx,
        film: films[idx],
        topLabel: `${offset === 0 ? '今天 · ' : ''}${sh.dateStr}`,
        clickLabel: `${sh.displayDate} · 片单回看`,
      });
    }
  } else {
    items = films.map((film, idx) => ({
      idx,
      film,
      topLabel: `#${String(idx + 1).padStart(2, '0')} · ${film.year}`,
      clickLabel: `全部片库 · #${String(idx + 1).padStart(2, '0')}`,
    }));
    if (shelfMode === 'watched') {
      items = items.filter(({ film }) => Boolean(notes[film.id]?.watched));
    } else if (shelfMode === 'unwatched') {
      items = items.filter(({ film }) => !notes[film.id]?.watched);
    }
  }

  const kw = (filmShelfSearch?.value || '').trim().toLowerCase();
  if (kw) {
    items = items.filter(({ film }) =>
      `${film.title} ${film.originalTitle} ${film.director} ${film.genre} ${film.year}`.toLowerCase().includes(kw)
    );
  }

  const watchedCount = films.filter((f) => notes[f.id]?.watched).length;
  document.getElementById('shelfSummary').textContent = `已看 ${watchedCount} / ${films.length}`;

  if (!items.length) {
    shelfGrid.innerHTML = `<div class="card" style="grid-column:1 / -1;text-align:center;padding:36px 20px;color:var(--text-secondary);">没有找到匹配的影片</div>`;
    return;
  }

  shelfGrid.innerHTML = items
    .map(({ idx, film, topLabel, clickLabel }) => {
      const log = notes[film.id] || {};
      const palette = (film.palette || [film.accentColor || '#6366f1']).slice(0, 5);
      const badge = log.watched
        ? `<span style="color:#6ee7b7;">✓${log.rating ? ` ★${log.rating}` : ''}</span>`
        : `<span style="color:#fbbf24;">★ ${escapeHtml(film.rating)}</span>`;
      return `
        <button class="film-crate-card ${idx === currentFilmIdx ? 'selected' : ''}" data-idx="${idx}" data-label="${escapeHtml(clickLabel)}">
          <div class="film-crate-poster" style="background:linear-gradient(155deg, ${escapeHtml(palette[0] || '#09090b')} 0%, ${escapeHtml(palette[1] || '#18181b')} 60%, ${escapeHtml(palette[2] || film.accentColor || '#6366f1')}55 100%);">
            <div class="film-crate-poster-fallback">${escapeHtml(film.title)}</div>
            ${
              film.posterUrl
                ? `<img src="${escapeHtml(film.posterUrl)}" alt="${escapeHtml(film.title)}" loading="lazy" referrerpolicy="no-referrer" onload="this.classList.add('loaded')" onerror="this.remove()" />`
                : ''
            }
          </div>
          <div class="film-crate-palette">
            ${palette.map((hex) => `<span style="background:${escapeHtml(hex)};"></span>`).join('')}
          </div>
          <div class="film-crate-body">
            <div style="display:flex;justify-content:space-between;gap:6px;font-family:var(--font-mono);font-size:10.5px;color:var(--text-muted);margin-bottom:5px;">
              <span>${escapeHtml(topLabel)}</span>
              ${badge}
            </div>
            <div style="font-size:13.5px;font-weight:600;margin-bottom:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
              ${escapeHtml(film.title)}
            </div>
            <div style="font-size:11.5px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
              ${escapeHtml(film.director)} · ${escapeHtml(film.year)}
            </div>
          </div>
        </button>
      `;
    })
    .join('');

  shelfGrid.querySelectorAll('.film-crate-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      renderFilm(Number(btn.dataset.idx), btn.dataset.label);
      closeFilmShelfDrawer();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
}

function startMidnightCountdown() {
  const el = document.getElementById('midnightCountdown');
  let lastDay = getShanghaiDate(0).dayNumber;

  const tick = () => {
    const sh = getShanghaiDate(0);
    el.textContent = `距离 00:00 自动换片 ${formatCountdown(sh.msUntilMidnight)}`;
    if (sh.dayNumber !== lastDay && films.length > 0) {
      lastDay = sh.dayNumber;
      todayFilmIdx = getDailyItemIndex(films.length, 0, 7);
      renderFilm(todayFilmIdx, '今日推荐 · 刚过零点已自动换片');
      renderShelf();
    }
  };
  tick();
  setInterval(tick, 1000);
}

document.querySelectorAll('[data-shelf-tab]').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('[data-shelf-tab]').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    shelfMode = tab.dataset.shelfTab;
    renderShelf();
  });
});

filmShelfSearch.addEventListener('input', renderShelf);

btnToday.addEventListener('click', () => {
  renderFilm(todayFilmIdx);
  renderShelf();
});

document.getElementById('btnRandomFilm').addEventListener('click', () => {
  if (films.length <= 1) return;
  let next = currentFilmIdx;
  while (next === currentFilmIdx) {
    next = Math.floor(Math.random() * films.length);
  }
  renderFilm(next, '🎲 随机盲抽佳片');
  renderShelf();
});

btnToggleQuiz.addEventListener('click', () => {
  if (quizOpen) {
    closeFilmQuiz();
  } else {
    openFilmQuiz();
  }
});

btnQuizClose.addEventListener('click', closeFilmQuiz);
btnQuizNext.addEventListener('click', pickQuizRound);
btnQuizHint.addEventListener('click', () => {
  if (quizHintShown || quizAnswered) return;
  quizHintShown = true;
  quizExtraHint.style.display = 'block';
  btnQuizHint.disabled = true;
  btnQuizHint.textContent = '✓ 已显示提示';
});

btnToggleShelf.addEventListener('click', () => {
  if (filmShelfDrawer.classList.contains('open')) {
    closeFilmShelfDrawer();
  } else {
    openFilmShelfDrawer();
  }
});

btnCloseFilmShelf.addEventListener('click', closeFilmShelfDrawer);
filmShelfDrawer.addEventListener('click', (e) => {
  if (e.target === filmShelfDrawer) closeFilmShelfDrawer();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && filmShelfDrawer.classList.contains('open')) {
    closeFilmShelfDrawer();
  }
});

// ==================== 导出 PNG 日签海报 ====================
function loadImageForCanvas(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function drawWrappedText(ctx, text, x, y, maxWidth, lineHeight, maxLines) {
  const paragraphs = String(text || '').split('\n');
  let drawnLines = 0;
  let curY = y;

  for (let p = 0; p < paragraphs.length; p++) {
    const chars = Array.from(paragraphs[p]);
    let line = '';

    for (let i = 0; i < chars.length; i++) {
      const testLine = line + chars[i];
      if (ctx.measureText(testLine).width > maxWidth && line.length > 0) {
        if (drawnLines + 1 >= maxLines) {
          ctx.fillText(`${line.slice(0, -1)}…`, x, curY);
          return curY + lineHeight;
        }
        ctx.fillText(line, x, curY);
        line = chars[i];
        curY += lineHeight;
        drawnLines += 1;
      } else {
        line = testLine;
      }
    }

    if (line) {
      if (drawnLines + 1 >= maxLines && p < paragraphs.length - 1) {
        ctx.fillText(`${line.slice(0, -1)}…`, x, curY);
        return curY + lineHeight;
      }
      ctx.fillText(line, x, curY);
      curY += lineHeight;
      drawnLines += 1;
      if (drawnLines >= maxLines) return curY;
    }
  }

  return curY;
}

function drawFilmPosterCanvas(ctx, film, palette, posterImg, sh) {
  const accent = film.accentColor || '#6366f1';
  ctx.fillStyle = '#09090b';
  ctx.fillRect(0, 0, 900, 1200);
  const glow = ctx.createRadialGradient(450, 260, 40, 450, 260, 560);
  glow.addColorStop(0, `${accent}44`);
  glow.addColorStop(1, 'rgba(9,9,11,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 900, 1200);

  ctx.strokeStyle = 'rgba(255,255,255,0.1)';
  ctx.lineWidth = 2;
  ctx.strokeRect(42, 42, 816, 1116);

  ctx.fillStyle = '#a1a1aa';
  ctx.font = '500 22px monospace';
  ctx.fillText(`DAILY FILM · ${sh.displayDate}`, 84, 106);

  // 海报框
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(84, 146, 290, 435, 18);
  ctx.clip();
  if (posterImg) {
    const ratio = posterImg.width / Math.max(1, posterImg.height);
    const boxRatio = 290 / 435;
    let dw = 290;
    let dh = 435;
    let dx = 84;
    let dy = 146;
    if (ratio > boxRatio) {
      dw = 435 * ratio;
      dx = 84 - (dw - 290) / 2;
    } else {
      dh = 290 / ratio;
      dy = 146 - (dh - 435) / 2;
    }
    ctx.drawImage(posterImg, dx, dy, dw, dh);
  } else {
    const grad = ctx.createLinearGradient(84, 146, 374, 581);
    grad.addColorStop(0, palette[0] || '#09090b');
    grad.addColorStop(0.55, palette[1] || '#18181b');
    grad.addColorStop(1, palette[2] || accent);
    ctx.fillStyle = grad;
    ctx.fillRect(84, 146, 290, 435);
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = '500 16px monospace';
    ctx.fillText(`#${String(currentFilmIdx + 1).padStart(2, '0')} · ${film.year}`, 110, 190);
    ctx.fillStyle = '#fafafa';
    ctx.font = '700 32px sans-serif';
    drawWrappedText(ctx, film.title, 110, 420, 238, 40, 3);
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.font = '400 18px sans-serif';
    ctx.fillText(film.director, 110, 546);
  }
  ctx.restore();

  // 右侧影片信息
  ctx.fillStyle = '#fafafa';
  ctx.font = '700 42px sans-serif';
  let infoY = drawWrappedText(ctx, film.title, 410, 210, 406, 52, 2);

  ctx.fillStyle = '#a1a1aa';
  ctx.font = '500 22px sans-serif';
  infoY = drawWrappedText(ctx, film.originalTitle || '', 410, infoY + 4, 406, 30, 2);

  ctx.fillStyle = '#d4d4d8';
  ctx.font = '500 21px sans-serif';
  ctx.fillText(`导演 · ${film.director}`, 410, infoY + 26);

  ctx.fillStyle = '#a1a1aa';
  ctx.font = '400 19px monospace';
  ctx.fillText(`${film.year} · ${film.runtime}`, 410, infoY + 62);
  ctx.fillText(`${film.country} · ${film.genre}`, 410, infoY + 94);

  ctx.fillStyle = '#fbbf24';
  ctx.font = '600 24px monospace';
  ctx.fillText(`★ ${film.rating}`, 410, infoY + 138);

  // 5 色色盘
  ctx.fillStyle = '#71717a';
  ctx.font = '500 17px monospace';
  ctx.fillText('FILM COLOR PALETTE', 84, 636);
  const swatchCount = palette.length;
  const gap = 12;
  const swatchW = (732 - gap * (swatchCount - 1)) / Math.max(1, swatchCount);
  palette.forEach((hex, i) => {
    const sx = 84 + i * (swatchW + gap);
    ctx.fillStyle = hex;
    ctx.beginPath();
    ctx.roundRect(sx, 654, swatchW, 56, 10);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#a1a1aa';
    ctx.font = '500 15px monospace';
    ctx.fillText(hex.toUpperCase(), sx + 4, 734);
  });

  // 经典台词
  ctx.fillStyle = accent;
  ctx.fillRect(84, 774, 5, 112);
  ctx.fillStyle = '#f4f4f5';
  ctx.font = 'italic 24px sans-serif';
  drawWrappedText(ctx, `“${film.quote}”`, 110, 808, 706, 36, 3);

  // 个人短评或影评
  const log = loadNotes()[film.id] || {};
  const bodyText = log.note ? `「${log.note}」\n${film.review}` : film.review;
  ctx.fillStyle = '#d4d4d8';
  ctx.font = '400 22px sans-serif';
  drawWrappedText(ctx, bodyText, 84, 936, 732, 34, 4);

  if (log.rating) {
    ctx.fillStyle = '#fbbf24';
    ctx.font = '600 24px sans-serif';
    ctx.fillText('★'.repeat(log.rating) + '☆'.repeat(5 - log.rating), 84, 1094);
  }
  ctx.fillStyle = '#71717a';
  ctx.font = '500 19px monospace';
  ctx.fillText('DEV // HUB · DAILY FILM ARCHIVE', 84, 1128);
}

const btnExportFilmPoster = document.getElementById('btnExportFilmPoster');
if (btnExportFilmPoster) {
  btnExportFilmPoster.addEventListener('click', async () => {
    const film = films[currentFilmIdx];
    if (!film) return;
    const prevText = btnExportFilmPoster.textContent;
    btnExportFilmPoster.textContent = '生成中...';

    try {
      const palette = (film.palette || ['#09090b', film.accentColor || '#6366f1', '#27272a', '#a1a1aa', '#fafafa']).slice(0, 5);
      const sh = getShanghaiDate(0);
      const canvas = document.createElement('canvas');
      canvas.width = 900;
      canvas.height = 1200;
      const ctx = canvas.getContext('2d');

      let posterImg = null;
      if (currentPosterUrl) {
        try {
          posterImg = await loadImageForCanvas(currentPosterUrl);
        } catch (_) {
          posterImg = null;
        }
      }

      drawFilmPosterCanvas(ctx, film, palette, posterImg, sh);
      let dataUrl;
      try {
        dataUrl = canvas.toDataURL('image/png');
      } catch (_) {
        // External poster without CORS headers tainted canvas: redraw with palette fallback
        drawFilmPosterCanvas(ctx, film, palette, null, sh);
        dataUrl = canvas.toDataURL('image/png');
      }

      const link = document.createElement('a');
      link.download = `film-${film.id}-${sh.yyyymmdd}.png`;
      link.href = dataUrl;
      link.click();
      btnExportFilmPoster.textContent = '✓ 已导出';
      setTimeout(() => { btnExportFilmPoster.textContent = prevText; }, 1600);
    } catch (_) {
      btnExportFilmPoster.textContent = '导出失败';
      setTimeout(() => { btnExportFilmPoster.textContent = prevText; }, 1600);
    }
  });
}

async function init() {
  const res = await fetch('../data/films.json');
  films = await res.json();
  todayFilmIdx = getDailyItemIndex(films.length, 0, 7);
  const filmParam = new URLSearchParams(window.location.search).get('film');
  const requestedIdx = filmParam ? films.findIndex((f) => f.id === filmParam) : -1;
  if (requestedIdx >= 0 && requestedIdx !== todayFilmIdx) {
    renderFilm(requestedIdx, `🔗 直达佳片 · #${String(requestedIdx + 1).padStart(2, '0')}`);
  } else {
    renderFilm(todayFilmIdx);
  }
  renderShelf();
  startMidnightCountdown();
}

init();
