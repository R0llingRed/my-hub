import {
  buildFallbackCover,
  escapeHtml,
  fetchItunesMetadata,
  findTrackPreview,
  formatCountdown,
  getBeijingDate,
  getDailyAlbumIndex,
  startClock,
} from './common.js';

startClock(
  document.getElementById('clockDate'),
  document.getElementById('clockTime')
);

const audio = document.getElementById('audioPlayer');
const quizAudio = document.getElementById('quizAudio');
const vinylRecord = document.getElementById('vinylRecord');
const nowPlayingBar = document.getElementById('nowPlayingBar');
const nowPlayingTitle = document.getElementById('nowPlayingTitle');
const btnPlayPause = document.getElementById('btnPlayPause');
const progressTrack = document.getElementById('progressTrack');
const progressFill = document.getElementById('progressFill');
const audioTimeLabel = document.getElementById('audioTimeLabel');
const btnToday = document.getElementById('btnToday');
const btnAutoplayAlbum = document.getElementById('btnAutoplayAlbum');
const btnToggleShelf = document.getElementById('btnToggleShelf');
const shelfDrawer = document.getElementById('shelfDrawer');
const btnCloseShelf = document.getElementById('btnCloseShelf');
const shelfSearchInput = document.getElementById('shelfSearchInput');
const shelfGrid = document.getElementById('shelfGrid');

const btnListened = document.getElementById('btnListened');
const starBtns = Array.from(document.querySelectorAll('.star-btn'));
const albumNoteInput = document.getElementById('albumNoteInput');

const NOTES_KEY = 'vinyl_notes_v1';
const QUIZ_BEST_KEY = 'vinyl_quiz_best_streak';

let albums = [];
let currentAlbumIdx = 0;
let todayAlbumIdx = 0;
let currentPreviews = {};
let currentIndexedPreviews = {};
let currentCoverUrl = '';
let activeTrackIdx = -1;
let isScrubbing = false;
let albumAutoplay = false;
let shelfMode = 'recent'; // 'recent' | 'all'

function syncAlbumUrl(album, idx) {
  if (!album) return;
  const nextUrl =
    idx === todayAlbumIdx
      ? window.location.pathname
      : `${window.location.pathname}?album=${encodeURIComponent(album.id)}`;
  try {
    history.replaceState(null, '', nextUrl);
  } catch (_) {}
}

function getTrackPreview(album, trackIdx) {
  const track = album?.tracks?.[trackIdx];
  if (!track) return null;
  return findTrackPreview(track.title, currentPreviews) || currentIndexedPreviews[trackIdx] || null;
}

function findFirstPlayableTrack(album, fromIdx = 0) {
  const tracks = album?.tracks || [];
  for (let i = fromIdx; i < tracks.length; i++) {
    if (getTrackPreview(album, i)?.previewUrl) return i;
  }
  return -1;
}

function updateAutoplayBtn() {
  if (!btnAutoplayAlbum) return;
  const album = albums[currentAlbumIdx];
  const hasPlayable = album ? findFirstPlayableTrack(album, 0) >= 0 : false;
  btnAutoplayAlbum.style.display = hasPlayable ? 'inline-flex' : 'none';
  btnAutoplayAlbum.classList.toggle('btn-primary', albumAutoplay);
  btnAutoplayAlbum.textContent = albumAutoplay ? '⏹ 停止连播' : '▶ 巡礼连播';
}

function buildAppleMusicCnSearchUrl(album) {
  return `https://music.apple.com/cn/search?term=${encodeURIComponent(`${album.artist} ${album.title}`)}`;
}

function isSafeCnAppleMusicUrl(url) {
  return typeof url === 'string' && /^https:\/\/music\.apple\.com\/cn\//i.test(url);
}

// ==================== 个人听过打卡与笔记 ====================
function loadAllNotes() {
  try {
    return JSON.parse(localStorage.getItem(NOTES_KEY) || '{}');
  } catch (_) {
    return {};
  }
}

function saveAlbumLog(albumId, patch) {
  const all = loadAllNotes();
  const prev = all[albumId] || { listened: false, rating: 0, note: '' };
  all[albumId] = { ...prev, ...patch };
  try {
    localStorage.setItem(NOTES_KEY, JSON.stringify(all));
  } catch (_) {}
  return all[albumId];
}

function renderPersonalLog(album) {
  const log = loadAllNotes()[album.id] || { listened: false, rating: 0, note: '' };
  btnListened.classList.toggle('active', Boolean(log.listened));
  btnListened.textContent = log.listened ? '✓ 已听过' : '○ 标记已听';

  starBtns.forEach((btn) => {
    const star = Number(btn.dataset.star);
    btn.classList.toggle('filled', star <= (log.rating || 0));
  });

  albumNoteInput.value = log.note || '';
}

btnListened.addEventListener('click', () => {
  const album = albums[currentAlbumIdx];
  if (!album) return;
  const cur = loadAllNotes()[album.id] || {};
  saveAlbumLog(album.id, { listened: !cur.listened });
  renderPersonalLog(album);
  renderShelf();
});

starBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const album = albums[currentAlbumIdx];
    if (!album) return;
    const star = Number(btn.dataset.star);
    const cur = loadAllNotes()[album.id] || {};
    const nextRating = cur.rating === star ? 0 : star;
    saveAlbumLog(album.id, { rating: nextRating, listened: nextRating > 0 ? true : cur.listened });
    renderPersonalLog(album);
    renderShelf();
  });
});

let noteSaveTimer;
function flushAlbumNote() {
  const album = albums[currentAlbumIdx];
  if (!album) return;
  clearTimeout(noteSaveTimer);
  saveAlbumLog(album.id, { note: albumNoteInput.value.trim() });
}

albumNoteInput.addEventListener('input', () => {
  const album = albums[currentAlbumIdx];
  if (!album) return;
  const targetId = album.id;
  const value = albumNoteInput.value.trim();
  clearTimeout(noteSaveTimer);
  noteSaveTimer = setTimeout(() => {
    saveAlbumLog(targetId, { note: value });
  }, 240);
});

albumNoteInput.addEventListener('blur', flushAlbumNote);

// ==================== 播放器与倒计时 ====================
function formatSec(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = String(Math.floor(sec % 60)).padStart(2, '0');
  return `${m}:${s}`;
}

function updateProgressUI(currentTime, duration) {
  const dur = Number.isFinite(duration) && duration > 0 ? duration : 30;
  const pct = Math.min(100, Math.max(0, (currentTime / dur) * 100));
  progressFill.style.width = `${pct}%`;
  progressTrack.setAttribute('aria-valuenow', String(Math.round(pct)));
  audioTimeLabel.textContent = `${formatSec(currentTime)} / ${formatSec(dur)}`;
}

function startMidnightCountdown() {
  const el = document.getElementById('midnightCountdown');
  let lastDay = getBeijingDate(0).dayNumber;

  const tick = () => {
    const bj = getBeijingDate(0);
    el.textContent = `距离 00:00 自动换碟 ${formatCountdown(bj.msUntilMidnight)}`;
    if (bj.dayNumber !== lastDay && albums.length > 0) {
      lastDay = bj.dayNumber;
      todayAlbumIdx = getDailyAlbumIndex(albums.length, 0);
      renderAlbum(todayAlbumIdx, '今日推荐 · 刚过零点已自动换碟');
      renderShelf();
    }
  };
  tick();
  setInterval(tick, 1000);
}

function stopPlayback() {
  albumAutoplay = false;
  audio.pause();
  audio.currentTime = 0;
  vinylRecord.classList.remove('spinning');
  nowPlayingBar.classList.remove('visible');
  progressFill.style.width = '0%';
  audioTimeLabel.textContent = '0:00 / 0:30';
  activeTrackIdx = -1;
  document.querySelectorAll('.track-item.active').forEach((el) => el.classList.remove('active'));
  updateAutoplayBtn();
}

async function renderAlbum(idx, badgeText) {
  stopPlayback();
  currentAlbumIdx = idx;
  const album = albums[idx];
  const accent = album.accentColor || '#6366f1';

  document.documentElement.style.setProperty('--vinyl-accent', accent);
  document.getElementById('ambientGlow').style.background = `
    radial-gradient(ellipse 70% 50% at 30% 15%, ${accent}26, transparent 68%)
  `;

  const isToday = idx === todayAlbumIdx;
  btnToday.style.display = isToday ? 'none' : 'inline-flex';
  document.getElementById('dayBadge').textContent = badgeText || (isToday ? `${getBeijingDate(0).displayDate} · 今日一碟` : '随机 / 历史唱片');
  document.getElementById('albumYear').textContent = album.year;
  document.getElementById('albumGenre').textContent = album.genre;
  document.getElementById('albumIndexBadge').textContent = `#${String(idx + 1).padStart(2, '0')} / ${albums.length}`;
  document.getElementById('albumTitle').textContent = album.title;
  document.getElementById('albumArtist').textContent = album.artist;
  document.getElementById('albumReview').textContent = album.review;
  document.getElementById('trackCount').textContent = `${album.tracks.length} 首`;
  document.title = `${album.title} — 今日一碟`;

  renderPersonalLog(album);
  renderLineage(album);
  syncAlbumUrl(album, idx);

  const fallbackCover = buildFallbackCover(album);
  currentCoverUrl = fallbackCover;
  const coverEl = document.getElementById('albumCover');
  coverEl.src = fallbackCover;

  const q = encodeURIComponent(`${album.artist} ${album.title}`);
  const hasDirectCnApple = isSafeCnAppleMusicUrl(album.appleMusicUrl);
  const initialAppleHref = hasDirectCnApple ? album.appleMusicUrl : buildAppleMusicCnSearchUrl(album);
  const initialAppleTitle = hasDirectCnApple ? '直达 Apple Music 国区专辑页' : '在 Apple Music 国区搜索此专辑';
  document.getElementById('listenLinks').innerHTML = `
    <a class="btn btn-sm" href="https://music.163.com/#/search/m/?s=${q}&type=10" target="_blank" rel="noopener noreferrer">网易云音乐 ↗</a>
    <a class="btn btn-sm" href="https://open.spotify.com/search/${q}" target="_blank" rel="noopener noreferrer">Spotify ↗</a>
    <a class="btn btn-sm" id="appleMusicLink" href="${escapeHtml(initialAppleHref)}" title="${escapeHtml(initialAppleTitle)}" target="_blank" rel="noopener noreferrer">Apple Music 国区 ↗</a>
    <a class="btn btn-sm" href="https://www.youtube.com/results?search_query=${q}+full+album" target="_blank" rel="noopener noreferrer">YouTube ↗</a>
  `;

  currentPreviews = {};
  currentIndexedPreviews = {};
  renderTracks(album, {});

  const meta = await fetchItunesMetadata(album);
  if (currentAlbumIdx !== idx) return;
  if (meta.artwork) {
    currentCoverUrl = meta.artwork;
    coverEl.src = meta.artwork;
  }
  if (!hasDirectCnApple && isSafeCnAppleMusicUrl(meta.appleMusicCnUrl)) {
    const amEl = document.getElementById('appleMusicLink');
    if (amEl) {
      amEl.href = meta.appleMusicCnUrl;
      amEl.title = '直达 Apple Music 国区专辑页';
    }
  }
  currentPreviews = meta.previews || {};
  currentIndexedPreviews = meta.indexedPreviews || {};
  renderTracks(album, currentPreviews);
}

function renderTracks(album, previews) {
  const listEl = document.getElementById('tracklist');
  listEl.innerHTML = album.tracks
    .map((track, i) => {
      const matched = findTrackPreview(track.title, previews) || currentIndexedPreviews[i];
      const isActive = i === activeTrackIdx;
      return `
        <li class="track-item ${matched ? 'playable' : ''} ${isActive ? 'active' : ''}" data-idx="${i}">
          <div class="track-left">
            <span class="track-num">${isActive ? '▶' : String(i + 1).padStart(2, '0')}</span>
            <span class="track-title">${escapeHtml(track.title)}</span>
          </div>
          <div class="track-right">
            ${matched ? '<span class="preview-chip">▶ 30s</span>' : ''}
            <span>${escapeHtml(track.duration)}</span>
          </div>
        </li>
      `;
    })
    .join('');

  listEl.querySelectorAll('.track-item.playable').forEach((item) => {
    item.addEventListener('click', () => {
      playTrack(Number(item.dataset.idx));
    });
  });

  updateAutoplayBtn();
}

// ==================== 音乐血统与影响脉络 ====================
const lineageCard = document.getElementById('lineageCard');
const lineageByList = document.getElementById('lineageByList');
const lineageToList = document.getElementById('lineageToList');
const lineageByCount = document.getElementById('lineageByCount');
const lineageToCount = document.getElementById('lineageToCount');

function resolveLineageTargetIndex(entry, currentAlbumId) {
  if (!entry || !Array.isArray(albums)) return -1;
  if (entry.albumId) {
    const exact = albums.findIndex((a) => a.id === entry.albumId && a.id !== currentAlbumId);
    if (exact >= 0) return exact;
  }
  const needle = String(entry.name || '').trim().toLowerCase();
  if (!needle) return -1;
  return albums.findIndex(
    (a) => a.id !== currentAlbumId && String(a.artist || '').trim().toLowerCase() === needle
  );
}

function renderLineageColumn(containerEl, list, currentAlbumId) {
  if (!containerEl) return;
  if (!Array.isArray(list) || list.length === 0) {
    containerEl.innerHTML = `<div class="lineage-item"><span class="lineage-note">暂无记录</span></div>`;
    return;
  }

  containerEl.innerHTML = list
    .map((entry) => {
      const targetIdx = resolveLineageTargetIndex(entry, currentAlbumId);
      const targetAlbum = targetIdx >= 0 ? albums[targetIdx] : null;
      const noteHtml = entry.note ? `<div class="lineage-note">${escapeHtml(entry.note)}</div>` : '';

      if (targetAlbum) {
        return `
          <button type="button" class="lineage-item linked" data-lineage-idx="${targetIdx}">
            <div class="lineage-item-top">
              <span class="lineage-name">${escapeHtml(entry.name)}</span>
              <span class="lineage-chip">馆藏 · ${escapeHtml(targetAlbum.title)} ↗</span>
            </div>
            ${noteHtml}
          </button>
        `;
      }

      return `
        <div class="lineage-item">
          <div class="lineage-item-top">
            <span class="lineage-name">${escapeHtml(entry.name)}</span>
          </div>
          ${noteHtml}
        </div>
      `;
    })
    .join('');
}

function renderLineage(album) {
  if (!lineageCard) return;
  const byList = Array.isArray(album?.influencedBy) ? album.influencedBy : [];
  const toList = Array.isArray(album?.influenced) ? album.influenced : [];

  if (byList.length === 0 && toList.length === 0) {
    lineageCard.style.display = 'none';
    return;
  }

  lineageCard.style.display = '';
  if (lineageByCount) lineageByCount.textContent = `${byList.length} 项`;
  if (lineageToCount) lineageToCount.textContent = `${toList.length} 项`;

  renderLineageColumn(lineageByList, byList, album.id);
  renderLineageColumn(lineageToList, toList, album.id);
}

lineageCard?.addEventListener('click', (e) => {
  const trigger = e.target.closest('[data-lineage-idx]');
  if (!trigger) return;
  const idx = Number(trigger.dataset.lineageIdx);
  if (Number.isInteger(idx) && idx >= 0 && idx < albums.length) {
    quizAudio.pause();
    renderAlbum(idx, '🕸 血统溯源 · 关联唱片');
    renderShelf();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
});

function playTrack(trackIdx) {
  const album = albums[currentAlbumIdx];
  const track = album.tracks[trackIdx];
  const matched = findTrackPreview(track.title, currentPreviews) || currentIndexedPreviews[trackIdx];
  if (!matched?.previewUrl) return;

  // 与猜碟音频互斥
  quizAudio.pause();

  if (activeTrackIdx === trackIdx && !audio.paused) {
    audio.pause();
    return;
  }

  activeTrackIdx = trackIdx;
  audio.src = matched.previewUrl;
  audio.play().catch(() => {});
  nowPlayingTitle.textContent = track.title;
  nowPlayingBar.classList.add('visible');
  renderTracks(album, currentPreviews);
}

audio.addEventListener('play', () => {
  quizAudio.pause();
  vinylRecord.classList.add('spinning');
  btnPlayPause.textContent = '⏸ 暂停';
});

audio.addEventListener('pause', () => {
  vinylRecord.classList.remove('spinning');
  btnPlayPause.textContent = '▶ 继续';
});

audio.addEventListener('ended', () => {
  if (albumAutoplay) {
    const album = albums[currentAlbumIdx];
    const nextIdx = findFirstPlayableTrack(album, activeTrackIdx + 1);
    if (nextIdx >= 0) {
      playTrack(nextIdx);
      return;
    }
    albumAutoplay = false;
    updateAutoplayBtn();
  }
  vinylRecord.classList.remove('spinning');
  progressFill.style.width = '0%';
  btnPlayPause.textContent = '▶ 重播';
});

audio.addEventListener('timeupdate', () => {
  if (!isScrubbing && audio.duration) {
    updateProgressUI(audio.currentTime, audio.duration);
  }
});

audio.addEventListener('loadedmetadata', () => {
  updateProgressUI(audio.currentTime, audio.duration);
});

function seekByClientX(clientX) {
  const rect = progressTrack.getBoundingClientRect();
  if (!rect.width) return;
  const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 30;
  const targetTime = ratio * dur;
  updateProgressUI(targetTime, dur);
  if (Number.isFinite(audio.duration) && audio.duration > 0) {
    audio.currentTime = targetTime;
  }
}

progressTrack.addEventListener('pointerdown', (e) => {
  isScrubbing = true;
  progressTrack.classList.add('dragging');
  progressTrack.setPointerCapture(e.pointerId);
  seekByClientX(e.clientX);
});

progressTrack.addEventListener('pointermove', (e) => {
  if (!isScrubbing) return;
  seekByClientX(e.clientX);
});

const finishScrub = (e) => {
  if (!isScrubbing) return;
  seekByClientX(e.clientX);
  isScrubbing = false;
  progressTrack.classList.remove('dragging');
};

progressTrack.addEventListener('pointerup', finishScrub);
progressTrack.addEventListener('pointercancel', finishScrub);

progressTrack.addEventListener('keydown', (e) => {
  if (!audio.duration) return;
  if (e.key === 'ArrowRight') {
    audio.currentTime = Math.min(audio.duration, audio.currentTime + 3);
  } else if (e.key === 'ArrowLeft') {
    audio.currentTime = Math.max(0, audio.currentTime - 3);
  }
});

btnPlayPause.addEventListener('click', () => {
  if (audio.paused) {
    audio.play().catch(() => {});
  } else {
    audio.pause();
  }
});

if (btnAutoplayAlbum) {
  btnAutoplayAlbum.addEventListener('click', () => {
    const album = albums[currentAlbumIdx];
    if (!album) return;
    if (albumAutoplay) {
      albumAutoplay = false;
      audio.pause();
      updateAutoplayBtn();
      return;
    }
    const firstIdx = findFirstPlayableTrack(album, 0);
    if (firstIdx < 0) return;
    albumAutoplay = true;
    updateAutoplayBtn();
    if (activeTrackIdx < 0 || audio.ended) {
      playTrack(firstIdx);
    } else if (audio.paused) {
      audio.play().catch(() => {});
    }
  });
}

// ==================== 盲听猜碟小游戏 ====================
const quizPanel = document.getElementById('quizPanel');
const btnToggleQuiz = document.getElementById('btnToggleQuiz');
const btnCloseQuiz = document.getElementById('btnCloseQuiz');
const quizCover = document.getElementById('quizCover');
const quizMysteryMask = document.getElementById('quizMysteryMask');
const quizMysteryVinyl = document.getElementById('quizMysteryVinyl');
const quizPrompt = document.getElementById('quizPrompt');
const quizHint = document.getElementById('quizHint');
const btnQuizClue = document.getElementById('btnQuizClue');
const quizOptionsEl = document.getElementById('quizOptions');
const quizResultText = document.getElementById('quizResultText');
const btnNextQuiz = document.getElementById('btnNextQuiz');
const btnQuizPlay = document.getElementById('btnQuizPlay');
const quizProgressFill = document.getElementById('quizProgressFill');
const quizTimeLabel = document.getElementById('quizTimeLabel');
const quizPlayerBar = document.getElementById('quizPlayerBar');
const quizStreakBadge = document.getElementById('quizStreakBadge');

let quizStreak = 0;
let quizBest = Number(localStorage.getItem(QUIZ_BEST_KEY) || '0');
let quizTargetIdx = -1;
let quizLocked = false;
let quizTrackTitle = '';

function updateQuizStreakUI() {
  quizStreakBadge.textContent = `连胜 ${quizStreak} · 最高 ${quizBest}`;
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

async function startQuizRound() {
  if (albums.length < 4) return;
  quizLocked = false;
  quizAudio.pause();
  quizAudio.currentTime = 0;
  quizMysteryVinyl.classList.remove('spinning');
  quizProgressFill.style.width = '0%';
  quizTimeLabel.textContent = '0:00';
  btnNextQuiz.style.display = 'none';
  btnQuizClue.style.display = 'none';
  quizResultText.textContent = '';
  quizCover.classList.add('blurred');
  quizMysteryMask.classList.remove('revealed');
  quizPrompt.textContent = '正在抽取随机谜题与前奏片段...';
  quizHint.textContent = '封面已隐藏 · 准备就绪后点击播放前奏';
  quizOptionsEl.innerHTML = '';
  updateQuizStreakUI();

  // 尝试抽取有 30s 试听的专辑（最多试 4 个候选）
  const candidateIndices = shuffleArray(albums.map((_, i) => i).filter((i) => i !== quizTargetIdx)).slice(0, 4);
  let chosenIdx = candidateIndices[0];
  let chosenMeta = null;
  let chosenPreview = null;

  for (const idx of candidateIndices) {
    const album = albums[idx];
    const meta = await fetchItunesMetadata(album);
    const previewList = Object.entries(meta.previews || {});
    if (previewList.length > 0) {
      chosenIdx = idx;
      chosenMeta = meta;
      const picked = previewList[Math.floor(Math.random() * previewList.length)];
      chosenPreview = picked[1]?.previewUrl || null;
      const matchedTrack = album.tracks.find((t) => findTrackPreview(t.title, { [picked[0]]: picked[1] }));
      quizTrackTitle = matchedTrack?.title || '专辑曲目';
      break;
    }
    if (!chosenMeta) chosenMeta = meta;
  }

  quizTargetIdx = chosenIdx;
  const targetAlbum = albums[chosenIdx];
  quizCover.src = chosenMeta?.artwork || buildFallbackCover(targetAlbum);

  if (chosenPreview) {
    quizPlayerBar.style.display = 'flex';
    quizAudio.src = chosenPreview;
    quizMysteryMask.classList.remove('revealed');
    quizPrompt.textContent = '盲听挑战：这是哪张经典唱片？';
    quizHint.textContent = '封面已隐藏 · 点击下方播放 30 秒前奏（答完后揭晓封面）';
    btnQuizClue.style.display = 'inline-flex';
    btnQuizPlay.textContent = '▶ 播放前奏';
  } else {
    quizPlayerBar.style.display = 'none';
    quizMysteryMask.classList.add('revealed');
    quizPrompt.textContent = `模糊封面猜碟 · ${targetAlbum.year} · ${targetAlbum.genre}`;
    quizHint.textContent = '当前网络未获取到试听片段，已切换为模糊封面视觉猜碟模式';
  }

  const distractors = shuffleArray(albums.map((_, i) => i).filter((i) => i !== chosenIdx)).slice(0, 3);
  const optionIndices = shuffleArray([chosenIdx, ...distractors]);

  quizOptionsEl.innerHTML = optionIndices
    .map((idx) => {
      const a = albums[idx];
      return `
        <button class="quiz-opt" data-idx="${idx}">
          <div style="font-size:13.5px;font-weight:600;margin-bottom:2px;">${escapeHtml(a.title)}</div>
          <div style="font-size:12px;color:var(--text-secondary);">${escapeHtml(a.artist)} · ${a.year}</div>
        </button>
      `;
    })
    .join('');

  quizOptionsEl.querySelectorAll('.quiz-opt').forEach((btn) => {
    btn.addEventListener('click', () => handleQuizAnswer(Number(btn.dataset.idx), btn));
  });
}

function handleQuizAnswer(pickedIdx, btnEl) {
  if (quizLocked) return;
  quizLocked = true;
  quizMysteryMask.classList.add('revealed');
  quizCover.classList.remove('blurred');
  btnQuizClue.style.display = 'none';

  const isCorrect = pickedIdx === quizTargetIdx;
  const target = albums[quizTargetIdx];

  quizOptionsEl.querySelectorAll('.quiz-opt').forEach((btn) => {
    btn.disabled = true;
    const idx = Number(btn.dataset.idx);
    if (idx === quizTargetIdx) btn.classList.add('correct');
  });

  if (isCorrect) {
    quizStreak += 1;
    if (quizStreak > quizBest) {
      quizBest = quizStreak;
      try {
        localStorage.setItem(QUIZ_BEST_KEY, String(quizBest));
      } catch (_) {}
    }
    quizResultText.innerHTML = `<span style="color:#6ee7b7;font-weight:600;">✓ 猜对了！</span> ${escapeHtml(target.title)}（${escapeHtml(quizTrackTitle)}）`;
  } else {
    btnEl.classList.add('wrong');
    quizStreak = 0;
    quizResultText.innerHTML = `<span style="color:#fda4af;font-weight:600;">✗ 差一点</span>，正确答案是 《${escapeHtml(target.title)}》`;
  }

  updateQuizStreakUI();
  btnNextQuiz.style.display = 'inline-flex';
}

btnToggleQuiz.addEventListener('click', () => {
  const opening = quizPanel.style.display === 'none';
  quizPanel.style.display = opening ? 'block' : 'none';
  btnToggleQuiz.classList.toggle('btn-primary', opening);
  if (opening) {
    audio.pause();
    startQuizRound();
  } else {
    quizAudio.pause();
  }
});

btnCloseQuiz.addEventListener('click', () => {
  quizPanel.style.display = 'none';
  btnToggleQuiz.classList.remove('btn-primary');
  quizAudio.pause();
});

btnNextQuiz.addEventListener('click', () => startQuizRound());

btnQuizPlay.addEventListener('click', () => {
  if (!quizAudio.src) return;
  audio.pause();
  if (quizAudio.paused) {
    quizAudio.play().catch(() => {});
  } else {
    quizAudio.pause();
  }
});

btnQuizClue.addEventListener('click', () => {
  const target = albums[quizTargetIdx];
  if (!target) return;
  quizHint.textContent = `提示线索：${target.year} 年 · ${target.genre}`;
  btnQuizClue.style.display = 'none';
});

quizAudio.addEventListener('play', () => {
  audio.pause();
  quizMysteryVinyl.classList.add('spinning');
  btnQuizPlay.textContent = '⏸ 暂停';
});

quizAudio.addEventListener('pause', () => {
  quizMysteryVinyl.classList.remove('spinning');
  btnQuizPlay.textContent = '▶ 播放前奏';
});

quizAudio.addEventListener('ended', () => {
  quizMysteryVinyl.classList.remove('spinning');
  quizProgressFill.style.width = '0%';
  quizTimeLabel.textContent = '0:00';
  btnQuizPlay.textContent = '▶ 重播前奏';
});

quizAudio.addEventListener('timeupdate', () => {
  const dur = Number.isFinite(quizAudio.duration) && quizAudio.duration > 0 ? quizAudio.duration : 30;
  quizProgressFill.style.width = `${Math.min(100, (quizAudio.currentTime / dur) * 100)}%`;
  quizTimeLabel.textContent = formatSec(quizAudio.currentTime);
});

document.getElementById('quizProgressTrack').addEventListener('click', (e) => {
  if (!Number.isFinite(quizAudio.duration) || quizAudio.duration <= 0) return;
  const rect = e.currentTarget.getBoundingClientRect();
  if (!rect.width) return;
  const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  quizAudio.currentTime = ratio * quizAudio.duration;
});

// ==================== Web Audio 黑胶底噪 / 雨声 + 极简番茄钟 ====================
const btnVinylNoise = document.getElementById('btnVinylNoise');
const btnRainNoise = document.getElementById('btnRainNoise');
const ambientStatus = document.getElementById('ambientStatus');

let audioCtx = null;
let activeAmbient = null; // 'vinyl' | 'rain' | null
let ambientCleanup = null;

function ensureAudioCtx() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function stopAmbient() {
  if (ambientCleanup) {
    ambientCleanup();
    ambientCleanup = null;
  }
  activeAmbient = null;
  btnVinylNoise.classList.remove('active');
  btnRainNoise.classList.remove('active');
  ambientStatus.textContent = '纯 Web Audio 合成 · 零流量';
}

function startAmbient(mode) {
  if (activeAmbient === mode) {
    stopAmbient();
    return;
  }
  stopAmbient();
  const ctx = ensureAudioCtx();
  if (!ctx) {
    ambientStatus.textContent = '当前浏览器不支持 Web Audio';
    return;
  }

  const bufferSize = ctx.sampleRate * 3;
  const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  if (mode === 'vinyl') {
    let lastOut = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.04 * white) / 1.04;
      let sample = lastOut * 0.45;
      // 随机细腻炒豆脉冲
      if (Math.random() < 0.0008) {
        sample += (Math.random() * 2 - 1) * 0.55;
      }
      data[i] = sample;
    }
  } else {
    // 柔和粉红噪声雨声
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.96300 * b1 + white * 0.2965164;
      b2 = 0.57000 * b2 + white * 1.0526913;
      data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.14;
    }
  }

  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;

  const filter = ctx.createBiquadFilter();
  filter.type = mode === 'vinyl' ? 'bandpass' : 'lowpass';
  filter.frequency.value = mode === 'vinyl' ? 1400 : 950;
  filter.Q.value = mode === 'vinyl' ? 0.65 : 0.7;

  const gain = ctx.createGain();
  gain.gain.value = mode === 'vinyl' ? 0.12 : 0.18;

  source.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  source.start();

  activeAmbient = mode;
  btnVinylNoise.classList.toggle('active', mode === 'vinyl');
  btnRainNoise.classList.toggle('active', mode === 'rain');
  ambientStatus.textContent = mode === 'vinyl' ? '正在播放：黑胶底噪' : '正在播放：深夜雨声';

  ambientCleanup = () => {
    try {
      source.stop();
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
    } catch (_) {}
  };
}

function playBellChime() {
  const ctx = ensureAudioCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  [523.25, 659.25, 783.99].forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.001, now + idx * 0.14);
    gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.14 + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.8);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + idx * 0.14);
    osc.stop(now + idx * 0.14 + 0.85);
  });
}

btnVinylNoise.addEventListener('click', () => startAmbient('vinyl'));
btnRainNoise.addEventListener('click', () => startAmbient('rain'));

// 极简番茄钟
const btnPomoMode = document.getElementById('btnPomoMode');
const pomoDisplay = document.getElementById('pomoDisplay');
const btnPomoToggle = document.getElementById('btnPomoToggle');
const btnPomoReset = document.getElementById('btnPomoReset');

let pomoMode = 'focus'; // 'focus' (25m) | 'break' (5m)
let pomoSecLeft = 25 * 60;
let pomoTimer = null;

function renderPomo() {
  const m = String(Math.floor(pomoSecLeft / 60)).padStart(2, '0');
  const s = String(pomoSecLeft % 60).padStart(2, '0');
  pomoDisplay.textContent = `${m}:${s}`;
  btnPomoToggle.textContent = pomoTimer ? '暂停' : '开始';
}

function resetPomo() {
  if (pomoTimer) {
    clearInterval(pomoTimer);
    pomoTimer = null;
  }
  pomoSecLeft = pomoMode === 'focus' ? 25 * 60 : 5 * 60;
  renderPomo();
}

btnPomoMode.addEventListener('click', () => {
  pomoMode = pomoMode === 'focus' ? 'break' : 'focus';
  btnPomoMode.textContent = pomoMode === 'focus' ? '🍅 专注 25m' : '☕ 休息 5m';
  resetPomo();
});

btnPomoToggle.addEventListener('click', () => {
  if (pomoTimer) {
    clearInterval(pomoTimer);
    pomoTimer = null;
    renderPomo();
    return;
  }
  ensureAudioCtx();
  pomoTimer = setInterval(() => {
    pomoSecLeft -= 1;
    if (pomoSecLeft <= 0) {
      clearInterval(pomoTimer);
      pomoTimer = null;
      pomoSecLeft = 0;
      playBellChime();
    }
    renderPomo();
  }, 1000);
  renderPomo();
});

btnPomoReset.addEventListener('click', resetPomo);
renderPomo();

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

document.getElementById('btnExportPoster').addEventListener('click', async () => {
  const album = albums[currentAlbumIdx];
  if (!album) return;
  const btn = document.getElementById('btnExportPoster');
  const prevText = btn.textContent;
  btn.textContent = '生成中...';

  try {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 1200;
    const ctx = canvas.getContext('2d');
    const accent = album.accentColor || '#6366f1';

    // 背景与氛围光晕
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, 900, 1200);
    const glow = ctx.createRadialGradient(450, 260, 40, 450, 260, 560);
    glow.addColorStop(0, `${accent}44`);
    glow.addColorStop(1, 'rgba(9,9,11,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 900, 1200);

    // 卡片边框
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.lineWidth = 2;
    ctx.strokeRect(42, 42, 816, 1116);

    // 顶部日期标签
    const bj = getBeijingDate(0);
    ctx.fillStyle = '#a1a1aa';
    ctx.font = '500 22px monospace';
    ctx.fillText(`DAILY VINYL · ${bj.displayDate}`, 84, 108);

    // 唱片圆盘
    ctx.beginPath();
    ctx.arc(580, 390, 200, 0, Math.PI * 2);
    ctx.fillStyle = '#111114';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(580, 390, 62, 0, Math.PI * 2);
    ctx.fillStyle = accent;
    ctx.fill();

    // 封面（CORS 失败时降级使用内置 SVG Cover）
    let coverImg;
    try {
      coverImg = await loadImageForCanvas(currentCoverUrl || buildFallbackCover(album));
    } catch (_) {
      coverImg = await loadImageForCanvas(buildFallbackCover(album));
    }
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(84, 168, 444, 444, 20);
    ctx.clip();
    ctx.drawImage(coverImg, 84, 168, 444, 444);
    ctx.restore();

    // 标题与艺术家
    ctx.fillStyle = '#fafafa';
    ctx.font = '700 44px sans-serif';
    let nextY = drawWrappedText(ctx, album.title, 84, 688, 732, 54, 2);

    ctx.fillStyle = '#a1a1aa';
    ctx.font = '500 28px sans-serif';
    ctx.fillText(`${album.artist} · ${album.year} · ${album.genre}`, 84, nextY + 12);

    // 短评或个人笔记
    const log = loadAllNotes()[album.id] || {};
    const bodyText = log.note ? `“${log.note}”\n${album.review}` : album.review;

    ctx.fillStyle = accent;
    ctx.fillRect(84, nextY + 54, 5, 220);

    ctx.fillStyle = '#d4d4d8';
    ctx.font = '400 24px sans-serif';
    drawWrappedText(ctx, bodyText, 110, nextY + 86, 706, 38, 6);

    // 评分与底栏
    if (log.rating) {
      ctx.fillStyle = '#fbbf24';
      ctx.font = '600 26px sans-serif';
      ctx.fillText('★'.repeat(log.rating) + '☆'.repeat(5 - log.rating), 84, 1086);
    }
    ctx.fillStyle = '#71717a';
    ctx.font = '500 20px monospace';
    ctx.fillText('DEV // HUB · PERSONAL DIGITAL WORKBENCH', 84, 1126);

    const dataUrl = canvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.download = `vinyl-${album.id}-${bj.yyyymmdd}.png`;
    link.href = dataUrl;
    link.click();
    btn.textContent = '✓ 已导出';
    setTimeout(() => { btn.textContent = prevText; }, 1600);
  } catch (_) {
    btn.textContent = '导出失败';
    setTimeout(() => { btn.textContent = prevText; }, 1600);
  }
});

// ==================== 唱片架抽屉（黑胶唱片店视觉 + 封面懒加载） ====================
let shelfHydrateToken = 0;

function openShelfDrawer() {
  shelfDrawer.classList.add('open');
  document.body.style.overflow = 'hidden';
  btnToggleShelf.classList.add('btn-primary');
  renderShelf();
}

function closeShelfDrawer() {
  shelfDrawer.classList.remove('open');
  document.body.style.overflow = '';
  btnToggleShelf.classList.remove('btn-primary');
  shelfHydrateToken += 1;
}

async function hydrateShelfArtworks(items, token) {
  const BATCH_SIZE = 3;
  for (let i = 0; i < items.length; i += BATCH_SIZE) {
    if (token !== shelfHydrateToken || !shelfDrawer.classList.contains('open')) return;
    const batch = items.slice(i, i + BATCH_SIZE);
    await Promise.allSettled(
      batch.map(async ({ album }) => {
        const meta = await fetchItunesMetadata(album);
        if (token !== shelfHydrateToken) return;
        if (meta?.artwork) {
          const img = shelfGrid.querySelector(`img[data-cover-id="${CSS.escape(album.id)}"]`);
          if (img && img.src !== meta.artwork) {
            img.src = meta.artwork;
          }
        }
      })
    );
  }
}

function renderShelf() {
  const notes = loadAllNotes();
  const tabAll = document.getElementById('tabAllAlbums');
  if (tabAll) tabAll.textContent = `全部曲库 (${albums.length})`;

  let items = [];
  if (shelfMode === 'recent') {
    for (let offset = 0; offset >= -6; offset--) {
      const bj = getBeijingDate(offset);
      const idx = getDailyAlbumIndex(albums.length, offset);
      items.push({
        idx,
        album: albums[idx],
        topLabel: `${offset === 0 ? '今天 · ' : ''}${bj.dateStr}`,
        clickLabel: `${bj.displayDate} · 唱片架回听`,
      });
    }
  } else {
    items = albums.map((album, idx) => ({
      idx,
      album,
      topLabel: `#${String(idx + 1).padStart(2, '0')} · ${album.year}`,
      clickLabel: `全部曲库 · #${String(idx + 1).padStart(2, '0')}`,
    }));
    if (shelfMode === 'listened') {
      items = items.filter(({ album }) => Boolean(notes[album.id]?.listened));
    } else if (shelfMode === 'unlistened') {
      items = items.filter(({ album }) => !notes[album.id]?.listened);
    }
  }

  const kw = (shelfSearchInput?.value || '').trim().toLowerCase();
  if (kw) {
    items = items.filter(({ album }) =>
      `${album.title} ${album.artist} ${album.genre} ${album.year}`.toLowerCase().includes(kw)
    );
  }

  const listenedCount = albums.filter((a) => notes[a.id]?.listened).length;
  document.getElementById('shelfSummary').textContent = `已听 ${listenedCount} / ${albums.length}`;

  if (!items.length) {
    shelfGrid.innerHTML = `
      <div class="card" style="grid-column:1 / -1;text-align:center;padding:36px 20px;color:var(--text-secondary);">
        没有找到匹配的唱片
      </div>
    `;
    return;
  }

  shelfGrid.innerHTML = items
    .map(({ idx, album, topLabel, clickLabel }) => {
      const log = notes[album.id] || {};
      const accent = album.accentColor || '#6366f1';
      const isSelected = idx === currentAlbumIdx;
      const badge = log.listened
        ? `<span style="color:#6ee7b7;">✓${log.rating ? ` ★${log.rating}` : ''}</span>`
        : '';

      return `
        <button
          class="crate-card ${isSelected ? 'selected' : ''}"
          style="--crate-accent:${escapeHtml(accent)};"
          data-idx="${idx}"
          data-label="${escapeHtml(clickLabel)}"
        >
          <div class="crate-sleeve-stage">
            <div class="crate-disc"></div>
            ${isSelected ? '<span class="crate-now-badge">PLAYING</span>' : ''}
            <img
              class="crate-cover"
              data-cover-id="${escapeHtml(album.id)}"
              src="${buildFallbackCover(album)}"
              alt="${escapeHtml(album.title)}"
              loading="lazy"
            />
          </div>
          <div class="crate-meta-top">
            <span>${escapeHtml(topLabel)}</span>
            ${badge}
          </div>
          <div class="crate-title">${escapeHtml(album.title)}</div>
          <div class="crate-artist">${escapeHtml(album.artist)}</div>
        </button>
      `;
    })
    .join('');

  shelfGrid.querySelectorAll('.crate-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.idx);
      quizAudio.pause();
      renderAlbum(idx, btn.dataset.label);
      closeShelfDrawer();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  if (shelfDrawer.classList.contains('open')) {
    shelfHydrateToken += 1;
    hydrateShelfArtworks(items, shelfHydrateToken);
  }
}

document.querySelectorAll('[data-shelf-tab]').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('[data-shelf-tab]').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    shelfMode = tab.dataset.shelfTab;
    renderShelf();
  });
});

shelfSearchInput.addEventListener('input', renderShelf);

// 顶部按钮与抽屉关闭交互
btnToday.addEventListener('click', () => {
  quizAudio.pause();
  renderAlbum(todayAlbumIdx);
  renderShelf();
});

document.getElementById('btnRandom').addEventListener('click', () => {
  if (albums.length <= 1) return;
  quizAudio.pause();
  let next = currentAlbumIdx;
  while (next === currentAlbumIdx) {
    next = Math.floor(Math.random() * albums.length);
  }
  renderAlbum(next, '🎲 随机盲抽一碟');
  renderShelf();
});

btnToggleShelf.addEventListener('click', () => {
  if (shelfDrawer.classList.contains('open')) {
    closeShelfDrawer();
  } else {
    openShelfDrawer();
  }
});

btnCloseShelf.addEventListener('click', closeShelfDrawer);
shelfDrawer.addEventListener('click', (e) => {
  if (e.target === shelfDrawer) closeShelfDrawer();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && shelfDrawer.classList.contains('open')) {
    closeShelfDrawer();
    return;
  }
  if (e.code === 'Space' && activeTrackIdx >= 0 && quizPanel.style.display === 'none') {
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button' || tag === 'a') return;
    e.preventDefault();
    if (audio.paused) {
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }
});

async function init() {
  const res = await fetch('../data/albums.json');
  albums = await res.json();
  todayAlbumIdx = getDailyAlbumIndex(albums.length, 0);
  const albumParam = new URLSearchParams(window.location.search).get('album');
  const requestedIdx = albumParam ? albums.findIndex((a) => a.id === albumParam) : -1;
  if (requestedIdx >= 0 && requestedIdx !== todayAlbumIdx) {
    renderAlbum(requestedIdx, `🔗 直达唱片 · #${String(requestedIdx + 1).padStart(2, '0')}`);
  } else {
    renderAlbum(todayAlbumIdx);
  }
  renderShelf();
  startMidnightCountdown();
}

init();
