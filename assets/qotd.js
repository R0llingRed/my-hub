import {
  copyText,
  escapeHtml,
  getDailyItemIndex,
  startClock,
} from './common.js';

startClock(
  document.getElementById('clockDate'),
  document.getElementById('clockTime')
);

const BOOKMARK_KEY = 'qotd_bookmarks_v1';
const BUGS_SOLVED_KEY = 'qotd_bugs_solved_v1';
const featuredCard = document.getElementById('featuredCard');
const archiveGrid = document.getElementById('archiveGrid');
const catChips = document.getElementById('catChips');
const searchInput = document.getElementById('searchInput');
const btnOnlyBookmarked = document.getElementById('btnOnlyBookmarked');
const bugStatsPill = document.getElementById('bugStatsPill');

let dataset = { tips: [], questions: [], bugs: [] };
let mode = 'tips'; // 'tips' | 'questions' | 'bugs'
let activeCat = '全部';
let onlyBookmarked = false;
let revealedAnswers = new Set();
let selectedBugLines = new Map(); // bugId -> lineNumber
let wrongBugAttempts = new Map(); // bugId -> lineNumber
let hintedBugs = new Set();
let revealedBugs = new Set();

function loadSet(key) {
  try {
    return new Set(JSON.parse(localStorage.getItem(key) || '[]'));
  } catch (_) {
    return new Set();
  }
}

function saveSet(key, set) {
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(set)));
  } catch (_) {}
}

let bookmarks = loadSet(BOOKMARK_KEY);
let solvedBugs = loadSet(BUGS_SOLVED_KEY);

function renderTipCard(item, isFeatured = false) {
  const isBm = bookmarks.has(item.id);
  return `
    <article class="${isFeatured ? '' : 'card'}">
      <div class="card-header" style="margin-bottom:8px;">
        <span class="card-kicker">${isFeatured ? '★ 今日推荐 · ' : ''}${escapeHtml(item.category)} · ${item.kind === 'cmd' ? '命令速记' : '核心概念'}</span>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-sm btn-copy-snippet" data-snippet="${escapeHtml(item.snippet)}">复制片段</button>
          <button class="btn btn-sm btn-bookmark ${isBm ? 'active' : ''}" data-id="${escapeHtml(item.id)}">${isBm ? '★ 已收藏' : '☆ 收藏'}</button>
        </div>
      </div>
      <h2 style="margin:0 0 4px;font-size:17px;">${escapeHtml(item.title)}</h2>
      <div style="font-size:13px;color:var(--text-secondary);margin-bottom:6px;">${escapeHtml(item.subtitle)}</div>
      <pre class="qotd-code">${escapeHtml(item.snippet)}</pre>
      <p style="margin:6px 0 6px;font-size:13px;line-height:1.65;color:#d4d4d8;">${escapeHtml(item.explanation)}</p>
      <div style="font-size:12px;color:var(--text-muted);">要点：${escapeHtml(item.takeaway)}</div>
    </article>
  `;
}

function renderQuestionCard(item, isFeatured = false) {
  const isBm = bookmarks.has(item.id);
  const isOpen = revealedAnswers.has(item.id);
  return `
    <article class="${isFeatured ? '' : 'card'}">
      <div class="card-header" style="margin-bottom:8px;">
        <span class="card-kicker">${isFeatured ? '★ 今日一问 · ' : ''}${escapeHtml(item.category)}</span>
        <button class="btn btn-sm btn-bookmark ${isBm ? 'active' : ''}" data-id="${escapeHtml(item.id)}">${isBm ? '★ 已收藏' : '☆ 收藏'}</button>
      </div>
      <h2 style="margin:0 0 8px;font-size:16.5px;line-height:1.5;">${escapeHtml(item.question)}</h2>
      <div style="font-size:12.5px;color:var(--text-muted);margin-bottom:10px;">思路提示：${escapeHtml(item.hint)}</div>
      <div>
        <button class="btn btn-sm btn-primary btn-toggle-ans" data-id="${escapeHtml(item.id)}">
          ${isOpen ? '收起参考答案' : '显示参考答案'}
        </button>
      </div>
      ${
        isOpen
          ? `<div class="qotd-answer">
              <div style="margin-bottom:6px;">${escapeHtml(item.answer)}</div>
              <div style="font-size:12px;color:#a7f3d0;">延伸：${escapeHtml(item.followUp)}</div>
            </div>`
          : ''
      }
    </article>
  `;
}

function renderBugCard(item, isFeatured = false) {
  const isBm = bookmarks.has(item.id);
  const isSolved = solvedBugs.has(item.id);
  const isRevealed = isSolved || revealedBugs.has(item.id);
  const selectedLine = selectedBugLines.get(item.id) || null;
  const wrongLine = wrongBugAttempts.get(item.id) || null;
  const showHint = hintedBugs.has(item.id);
  const bugLineSet = new Set(item.bugLines || []);
  const sevClass = item.severity === '高危' ? 'bug-severity-high' : 'bug-severity-mid';

  const codeHtml = (item.code || [])
    .map((line, i) => {
      const lineNo = i + 1;
      let cls = '';
      if (isRevealed && bugLineSet.has(lineNo)) {
        cls = 'correct-line';
      } else if (!isRevealed && wrongLine === lineNo) {
        cls = 'wrong-line';
      } else if (!isRevealed && selectedLine === lineNo) {
        cls = 'selected';
      }
      return `
        <button type="button" class="bug-code-line ${cls}" data-bug-id="${escapeHtml(item.id)}" data-line="${lineNo}" ${isRevealed ? 'disabled' : ''}>
          <span class="bug-line-no">${String(lineNo).padStart(2, '0')}</span>
          <span class="bug-line-text">${escapeHtml(line || ' ')}</span>
        </button>
      `;
    })
    .join('');

  return `
    <article class="${isFeatured ? '' : 'card'}">
      <div class="card-header" style="margin-bottom:8px;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <span class="card-kicker">${isFeatured ? '★ 今日找茬 · ' : ''}${escapeHtml(item.category)}</span>
          <span class="tag">${escapeHtml(item.lang)}</span>
          <span class="tag ${sevClass}">${escapeHtml(item.severity)}</span>
          ${isSolved ? '<span class="tag" style="color:#6ee7b7;border-color:rgba(16,185,129,0.35);">✓ 已攻破</span>' : ''}
        </div>
        <button class="btn btn-sm btn-bookmark ${isBm ? 'active' : ''}" data-id="${escapeHtml(item.id)}">${isBm ? '★ 已收藏' : '☆ 收藏'}</button>
      </div>
      <h2 style="margin:0 0 4px;font-size:16.5px;line-height:1.45;">${escapeHtml(item.title)}</h2>
      <div style="font-size:12.5px;color:var(--text-secondary);margin-bottom:4px;">${escapeHtml(item.scenario)}</div>
      <div class="bug-code-box" role="group" aria-label="点击选择存在安全漏洞的代码行">${codeHtml}</div>

      ${
        !isRevealed
          ? `
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <button class="btn btn-sm btn-primary btn-submit-bug" data-bug-id="${escapeHtml(item.id)}" ${selectedLine ? '' : 'disabled'}>
                ${selectedLine ? `提交判断（第 ${selectedLine} 行）` : '请先点击有漏洞的代码行'}
              </button>
              <button class="btn btn-sm btn-bug-hint" data-bug-id="${escapeHtml(item.id)}">${showHint ? '隐藏提示' : '💡 提示'}</button>
              <button class="btn btn-sm btn-bug-reveal" data-bug-id="${escapeHtml(item.id)}">查看解析</button>
            </div>
            ${showHint ? `<div style="margin-top:8px;font-size:12px;color:#fde68a;">💡 提示：${escapeHtml(item.hint)}</div>` : ''}
            ${
              wrongLine
                ? `<div class="bug-feedback wrong">✕ 第 ${wrongLine} 行不是核心漏洞根因，再检查一遍或点「提示」试试。</div>`
                : ''
            }
          `
          : `
            <div class="bug-feedback solved">
              <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;margin-bottom:6px;">
                <strong style="color:#6ee7b7;">${isSolved ? '✓ 命中漏洞行' : '参考解析'}（第 ${(item.bugLines || []).join(' / ')} 行）</strong>
                <span class="tag">${escapeHtml(item.cwe)}</span>
              </div>
              <div style="margin-bottom:8px;"><strong>攻击手法：</strong>${escapeHtml(item.exploit)}</div>
              <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:4px;">修复参考：</div>
              <pre class="qotd-code" style="margin:0;">${escapeHtml(item.fix)}</pre>
              <div style="margin-top:8px;display:flex;gap:6px;">
                <button class="btn btn-sm btn-copy-snippet" data-snippet="${escapeHtml(item.fix)}">复制修复代码</button>
                <button class="btn btn-sm btn-bug-reset" data-bug-id="${escapeHtml(item.id)}">重新挑战</button>
              </div>
            </div>
          `
      }
    </article>
  `;
}

function renderCategories(list) {
  const cats = ['全部', ...Array.from(new Set(list.map((i) => i.category)))];
  if (!cats.includes(activeCat)) activeCat = '全部';
  catChips.innerHTML = cats
    .map(
      (cat) =>
        `<button class="btn btn-sm cat-chip ${cat === activeCat ? 'active' : ''}" data-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`
    )
    .join('');

  catChips.querySelectorAll('.cat-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeCat = btn.dataset.cat;
      render();
    });
  });
}

function bindCardActions(root) {
  root.querySelectorAll('.btn-copy-snippet').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const origLabel = btn.dataset.origLabel || btn.textContent;
      btn.dataset.origLabel = origLabel;
      const ok = await copyText(btn.dataset.snippet);
      btn.textContent = ok ? '✓ 已复制' : '复制失败';
      setTimeout(() => {
        btn.textContent = origLabel;
      }, 1400);
    });
  });

  root.querySelectorAll('.btn-bookmark').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      if (bookmarks.has(id)) {
        bookmarks.delete(id);
      } else {
        bookmarks.add(id);
      }
      saveSet(BOOKMARK_KEY, bookmarks);
      render();
    });
  });

  root.querySelectorAll('.btn-toggle-ans').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      if (revealedAnswers.has(id)) {
        revealedAnswers.delete(id);
      } else {
        revealedAnswers.add(id);
      }
      render();
    });
  });

  root.querySelectorAll('.bug-code-line').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.bugId;
      const line = Number(btn.dataset.line);
      selectedBugLines.set(id, line);
      wrongBugAttempts.delete(id);
      render();
    });
  });

  root.querySelectorAll('.btn-submit-bug').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.bugId;
      const chosen = selectedBugLines.get(id);
      const bug = (dataset.bugs || []).find((b) => b.id === id);
      if (!bug || !chosen) return;
      if ((bug.bugLines || []).includes(chosen)) {
        solvedBugs.add(id);
        revealedBugs.add(id);
        wrongBugAttempts.delete(id);
        saveSet(BUGS_SOLVED_KEY, solvedBugs);
      } else {
        wrongBugAttempts.set(id, chosen);
      }
      render();
    });
  });

  root.querySelectorAll('.btn-bug-hint').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.bugId;
      if (hintedBugs.has(id)) {
        hintedBugs.delete(id);
      } else {
        hintedBugs.add(id);
      }
      render();
    });
  });

  root.querySelectorAll('.btn-bug-reveal').forEach((btn) => {
    btn.addEventListener('click', () => {
      revealedBugs.add(btn.dataset.bugId);
      wrongBugAttempts.delete(btn.dataset.bugId);
      render();
    });
  });

  root.querySelectorAll('.btn-bug-reset').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.bugId;
      solvedBugs.delete(id);
      revealedBugs.delete(id);
      selectedBugLines.delete(id);
      wrongBugAttempts.delete(id);
      hintedBugs.delete(id);
      saveSet(BUGS_SOLVED_KEY, solvedBugs);
      render();
    });
  });
}

function render() {
  const list =
    mode === 'tips'
      ? dataset.tips || []
      : mode === 'questions'
      ? dataset.questions || []
      : dataset.bugs || [];
  renderCategories(list);

  if (bugStatsPill) {
    if (mode === 'bugs') {
      const totalBugs = (dataset.bugs || []).length;
      const solvedCount = (dataset.bugs || []).filter((b) => solvedBugs.has(b.id)).length;
      bugStatsPill.style.display = 'inline-flex';
      bugStatsPill.textContent = `已攻破 ${solvedCount} / ${totalBugs}`;
    } else {
      bugStatsPill.style.display = 'none';
    }
  }

  const salt = mode === 'tips' ? 13 : mode === 'questions' ? 29 : 43;
  const todayIdx = getDailyItemIndex(list.length, 0, salt);
  const todayItem = list[todayIdx];
  featuredCard.innerHTML = todayItem
    ? mode === 'tips'
      ? renderTipCard(todayItem, true)
      : mode === 'questions'
      ? renderQuestionCard(todayItem, true)
      : renderBugCard(todayItem, true)
    : '';

  const kw = searchInput.value.trim().toLowerCase();
  const filtered = list.filter((item) => {
    if (activeCat !== '全部' && item.category !== activeCat) return false;
    if (onlyBookmarked && !bookmarks.has(item.id)) return false;
    if (!kw) return true;
    const hay = JSON.stringify(item).toLowerCase();
    return hay.includes(kw);
  });

  if (!filtered.length) {
    archiveGrid.innerHTML = `<div class="card" style="grid-column:1 / -1;text-align:center;padding:36px;color:var(--text-secondary);">没有匹配的条目</div>`;
  } else {
    archiveGrid.innerHTML = filtered
      .map((item) =>
        mode === 'tips'
          ? renderTipCard(item, false)
          : mode === 'questions'
          ? renderQuestionCard(item, false)
          : renderBugCard(item, false)
      )
      .join('');
  }

  bindCardActions(featuredCard);
  bindCardActions(archiveGrid);
}

function setMode(nextMode) {
  if (!['tips', 'questions', 'bugs'].includes(nextMode)) return;
  mode = nextMode;
  activeCat = '全部';
  document.querySelectorAll('[data-mode]').forEach((t) => {
    t.classList.toggle('active', t.dataset.mode === mode);
  });
  render();
}

document.querySelectorAll('[data-mode]').forEach((tab) => {
  tab.addEventListener('click', () => {
    setMode(tab.dataset.mode);
  });
});

searchInput.addEventListener('input', render);

btnOnlyBookmarked.addEventListener('click', () => {
  onlyBookmarked = !onlyBookmarked;
  btnOnlyBookmarked.classList.toggle('btn-primary', onlyBookmarked);
  render();
});

async function init() {
  const res = await fetch('../data/daily-bits.json');
  dataset = await res.json();
  const hash = (window.location.hash || '').replace(/^#/, '');
  if (hash === 'bugs' || hash === 'questions' || hash === 'tips') {
    setMode(hash);
  } else {
    render();
  }
}

init();
