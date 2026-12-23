import { audioPlayer } from './audio.js';
import {
  applyReview,
  buildStudyQueue,
  computeSummary,
  createEmptyState,
  getWordStatus,
  loadState,
  previewNextInterval,
  saveState,
} from './srs.js';

const SCENE_LABELS = {
  daily: '日常交流',
  work: '工作场景',
  cet6: '六级语境',
};

const SPEAKER_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;

let vocabData = null;
let themeMap = new Map();
let state = loadState();

let activeTab = 'study';
let activeThemeId = null;
let sessionQueue = [];
let sessionCursor = 0;
let sessionCompleted = 0;
let isRevealed = false;
let showLetterHint = false;
let listenBlindLocal = false;

let libSearch = '';
let libLevel = 'all';
let libStatus = 'all';
let openThemes = new Set(['alignment']);

let toastTimer = null;

// DOM refs
const elTopTitle = document.getElementById('top-title');
const elQueuePill = document.getElementById('queue-pill');
const elStudyControls = document.getElementById('study-controls');
const elModeToggleBtn = document.getElementById('mode-toggle-btn');
const elModeToggleLabel = document.getElementById('mode-toggle-label');
const elSpeedToggleBtn = document.getElementById('speed-toggle-btn');
const elThemeBanner = document.getElementById('theme-banner');
const elThemeBannerText = document.getElementById('theme-banner-text');
const elThemeBannerClear = document.getElementById('theme-banner-clear');

const elStudyStage = document.getElementById('study-stage');
const elStudyDock = document.getElementById('study-dock');
const elLibraryList = document.getElementById('library-list');
const elProgressContent = document.getElementById('progress-content');

const elLibSearch = document.getElementById('lib-search');
const elLibSearchClear = document.getElementById('lib-search-clear');
const elSheetBackdrop = document.getElementById('detail-sheet-backdrop');
const elSheetMetaLabel = document.getElementById('sheet-meta-label');
const elSheetBody = document.getElementById('sheet-body');
const elSheetCloseBtn = document.getElementById('sheet-close-btn');
const elImportInput = document.getElementById('import-file-input');
const elToast = document.getElementById('toast');

function esc(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg) {
  elToast.textContent = msg;
  elToast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => elToast.classList.add('hidden'), 2400);
}

function applyThemeMode() {
  const mode = state.settings.themeMode || 'system';
  if (mode === 'dark') {
    document.documentElement.dataset.theme = 'dark';
  } else if (mode === 'light') {
    document.documentElement.dataset.theme = 'light';
  } else {
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = prefersDark ? 'dark' : 'light';
  }
}

function highlightSentence(sentence, phrase, cssClass) {
  if (!phrase) return esc(sentence);
  const parts = phrase.includes('...')
    ? phrase.split('...').map((p) => p.trim()).filter(Boolean)
    : [phrase];

  let remaining = sentence;
  let output = '';
  for (const part of parts) {
    const idx = remaining.toLowerCase().indexOf(part.toLowerCase());
    if (idx === -1) continue;
    output += esc(remaining.slice(0, idx));
    output += `<span class="${cssClass}">${esc(remaining.slice(idx, idx + part.length))}</span>`;
    remaining = remaining.slice(idx + part.length);
  }
  output += esc(remaining);
  return output;
}

function buildLetterHint(answer) {
  return answer
    .split(/\s+/)
    .map((tok) => {
      if (tok === '...') return '…';
      if (tok.length <= 2) return tok[0] + '_';
      return tok[0] + ' ' + '_ '.repeat(Math.min(tok.length - 1, 5)).trim();
    })
    .join('  ');
}

function renderClozeHtml(sentence, answer, hintVisible) {
  const segments = sentence.split('___');
  const answerParts = answer.includes('...')
    ? answer.split('...').map((p) => p.trim())
    : [answer];

  return segments
    .map((seg, i) => {
      let html = esc(seg);
      if (i < segments.length - 1) {
        const ansPart = answerParts[i] || answerParts[0];
        const blankText = hintVisible ? buildLetterHint(ansPart) : '？';
        html += `<span class="cloze-blank">${esc(blankText)}</span>`;
      }
      return html;
    })
    .join('');
}

function renderBackContentHtml(word) {
  const chunks = word.chunk
    .split('/')
    .map((c) => c.trim())
    .filter(Boolean);

  const scenesHtml = ['daily', 'work', 'cet6']
    .map((sk) => {
      const sc = word.scenes[sk];
      const hlClass = `hl-${sk}`;
      return `
        <div class="scene-item ${sk}">
          <div class="scene-body">
            <span class="scene-tag">${SCENE_LABELS[sk]}</span>
            <div class="scene-en">${highlightSentence(sc.en, sc.highlight, hlClass)}</div>
            <div class="scene-zh">${esc(sc.zh)}</div>
          </div>
          <button
            class="audio-icon-btn small js-play-audio"
            type="button"
            data-url="${esc(word.audio[sk])}"
            data-text="${esc(sc.en)}"
            aria-label="播放${SCENE_LABELS[sk]}例句"
          >${SPEAKER_SVG}</button>
        </div>
      `;
    })
    .join('');

  return `
    <div class="word-header">
      <div class="word-title-wrap">
        <div
          class="headword js-play-audio"
          data-url="${esc(word.audio.word)}"
          data-text="${esc(word.word)}"
        >${esc(word.word)}</div>
        <div class="phonetic-row">
          <span class="phonetic">${esc(word.phonetic)}</span>
          <span class="pos-tag">${esc(word.pos)}</span>
        </div>
        <div class="short-meaning">${esc(word.shortMeaning)}</div>
      </div>
      <button
        class="audio-icon-btn js-play-audio"
        type="button"
        data-url="${esc(word.audio.word)}"
        data-text="${esc(word.word)}"
        aria-label="播放单词发音"
      >${SPEAKER_SVG}</button>
    </div>

    <div class="core-image-box">
      <div class="core-image-label">核心画面 · 一句话看透</div>
      <div class="core-image-text">${esc(word.coreImage)}</div>
      <div class="chunk-strip">
        ${chunks.map((c) => `<span class="chunk-pill">${esc(c)}</span>`).join('')}
      </div>
    </div>

    <div class="scenes-stack">
      ${scenesHtml}
    </div>

    <div class="tip-box">
      <strong>六级替换 & 避坑：</strong>${esc(word.cet6Tip)}
    </div>
  `;
}

function updateTopBar() {
  const isStudy = activeTab === 'study';
  elStudyControls.classList.toggle('hidden', !isStudy);

  if (activeTab === 'study') {
    elTopTitle.textContent = activeThemeId ? '主题专刷' : '今日刷词';
    if (sessionQueue.length > 0 && sessionCursor < sessionQueue.length) {
      elQueuePill.textContent = `${sessionCursor + 1} / ${sessionQueue.length}`;
      elQueuePill.classList.remove('hidden');
    } else {
      elQueuePill.classList.add('hidden');
    }
  } else if (activeTab === 'library') {
    elTopTitle.textContent = '场景词库';
    elQueuePill.classList.add('hidden');
  } else {
    elTopTitle.textContent = '进度与设置';
    elQueuePill.classList.add('hidden');
  }

  elModeToggleLabel.textContent = state.settings.recallMode === 'cloze' ? '挖空想词' : '听句猜义';
  elSpeedToggleBtn.textContent = state.settings.playbackRate === 0.85 ? '0.85x' : '1.0x';
  elSpeedToggleBtn.classList.toggle('active', state.settings.playbackRate === 0.85);

  if (isStudy && activeThemeId && themeMap.has(activeThemeId)) {
    elThemeBannerText.textContent = `当前专刷：${themeMap.get(activeThemeId).title}`;
    elThemeBanner.classList.remove('hidden');
  } else {
    elThemeBanner.classList.add('hidden');
  }
}

function startStudySession(opts = {}) {
  audioPlayer.stop();
  activeThemeId = opts.themeId ?? activeThemeId;
  sessionQueue = buildStudyQueue(vocabData.words, state, {
    themeId: activeThemeId,
    extraNew: opts.extraNew || 0,
    freeReview: Boolean(opts.freeReview),
  });
  sessionCursor = 0;
  sessionCompleted = 0;
  isRevealed = false;
  showLetterHint = false;
  listenBlindLocal = Boolean(state.settings.blindListen);
  renderStudy();
}

function renderStudy() {
  updateTopBar();
  if (activeTab !== 'study') {
    elStudyDock.classList.add('hidden');
    return;
  }

  const currentItem = sessionQueue[sessionCursor];
  if (!currentItem) {
    renderStudyDone();
    return;
  }

  const { word, kind } = currentItem;
  const theme = themeMap.get(word.theme);
  const sceneKey = word.cloze.scene;
  const sceneObj = word.scenes[sceneKey];
  const levelBadge = word.level === 'L1'
    ? `<span class="badge badge-l1">L1 高频激活</span>`
    : `<span class="badge badge-l2">L2 职场×六级</span>`;
  const kindBadge = kind === 'new'
    ? `<span class="badge badge-theme">新词</span>`
    : `<span class="badge badge-theme">到期复习</span>`;
  const sceneBadge = `<span class="badge badge-scene-${sceneKey}">${SCENE_LABELS[sceneKey]}</span>`;

  if (!isRevealed) {
    let frontInner = '';
    if (state.settings.recallMode === 'cloze') {
      frontInner = `
        <div class="front-prompt-box">
          <div class="front-prompt-label">场景意图 · 想一下用哪个词</div>
          <div class="front-prompt-zh">${esc(word.cloze.promptZh)}</div>
        </div>
        <div class="cloze-sentence">${renderClozeHtml(word.cloze.sentence, word.cloze.answer, showLetterHint)}</div>
        <div class="front-helper-row">
          <button id="hint-toggle-btn" class="subtle-btn" type="button">
            ${showLetterHint ? '隐藏首字母' : '首字母提示'}
          </button>
          <button
            class="subtle-btn js-play-audio"
            type="button"
            data-url="${esc(word.audio[sceneKey])}"
            data-text="${esc(sceneObj.en)}"
          >
            ${SPEAKER_SVG}
            <span>听原句提示</span>
          </button>
        </div>
      `;
    } else {
      frontInner = `
        <div class="listen-hero">
          <button
            id="listen-main-play"
            class="listen-play-circle js-play-audio"
            type="button"
            data-url="${esc(word.audio[sceneKey])}"
            data-text="${esc(sceneObj.en)}"
            aria-label="播放原句音频"
          >${SPEAKER_SVG}</button>
          <div class="listen-caption">听原声语流，脑内直接反应出画面的意思</div>
          ${
            listenBlindLocal
              ? `<div class="blind-mask">纯盲听模式 · 先用耳朵抓重读实词</div>`
              : `<div class="listen-sentence">${highlightSentence(sceneObj.en, sceneObj.highlight, 'hl-neutral')}</div>`
          }
          <div class="front-helper-row">
            <button id="blind-toggle-btn" class="subtle-btn" type="button">
              ${listenBlindLocal ? '显示英文原句' : '切换纯盲听'}
            </button>
          </div>
        </div>
      `;
    }

    elStudyStage.innerHTML = `
      <article class="flashcard">
        <div class="card-meta-row">
          <div class="meta-left">${levelBadge}${kindBadge}<span class="badge badge-theme">${esc(theme?.title || '')}</span></div>
          ${sceneBadge}
        </div>
        ${frontInner}
      </article>
    `;

    elStudyDock.classList.remove('hidden');
    elStudyDock.innerHTML = `
      <button id="reveal-btn" class="primary-reveal-btn" type="button">揭晓场景解析</button>
    `;

    document.getElementById('reveal-btn')?.addEventListener('click', revealCard);
    document.getElementById('hint-toggle-btn')?.addEventListener('click', () => {
      showLetterHint = !showLetterHint;
      renderStudy();
    });
    document.getElementById('blind-toggle-btn')?.addEventListener('click', () => {
      listenBlindLocal = !listenBlindLocal;
      renderStudy();
    });
  } else {
    elStudyStage.innerHTML = `
      <article class="flashcard">
        <div class="card-meta-row">
          <div class="meta-left">${levelBadge}<span class="badge badge-theme">${esc(theme?.title || '')}</span></div>
          ${kindBadge}
        </div>
        ${renderBackContentHtml(word)}
      </article>
    `;

    const prevRec = state.records[word.id];
    const pAgain = previewNextInterval(prevRec, 'again');
    const pGood = previewNextInterval(prevRec, 'good');
    const pEasy = previewNextInterval(prevRec, 'easy');

    elStudyDock.classList.remove('hidden');
    elStudyDock.innerHTML = `
      <div class="rating-grid">
        <button class="rate-btn rate-again" data-rate="again" type="button">
          <span class="rate-label">生疏</span>
          <span class="rate-sub">${esc(pAgain.label)}</span>
        </button>
        <button class="rate-btn rate-good" data-rate="good" type="button">
          <span class="rate-label">眼熟</span>
          <span class="rate-sub">${esc(pGood.label)}</span>
        </button>
        <button class="rate-btn rate-easy" data-rate="easy" type="button">
          <span class="rate-label">秒出</span>
          <span class="rate-sub">${esc(pEasy.label)}</span>
        </button>
      </div>
    `;

    elStudyDock.querySelectorAll('.rate-btn').forEach((btn) => {
      btn.addEventListener('click', () => handleRating(btn.dataset.rate));
    });
  }

  bindAudioButtons(elStudyStage);
}

function revealCard() {
  isRevealed = true;
  renderStudy();
  const current = sessionQueue[sessionCursor];
  if (current) {
    // Auto-pronounce headword gently on reveal
    const firstWordBtn = elStudyStage.querySelector('.audio-icon-btn');
    audioPlayer.play(current.word.audio.word, current.word.word, firstWordBtn);
  }
}

function handleRating(rating) {
  audioPlayer.stop();
  const current = sessionQueue[sessionCursor];
  if (!current) return;

  applyReview(state, current.word.id, rating);
  sessionCompleted += 1;

  // If rated "again", re-insert 3 cards later in the current session for immediate reinforcement
  if (rating === 'again') {
    const insertAt = Math.min(sessionCursor + 4, sessionQueue.length);
    sessionQueue.splice(insertAt, 0, { word: current.word, kind: 'review' });
  }

  sessionCursor += 1;
  isRevealed = false;
  showLetterHint = false;
  listenBlindLocal = Boolean(state.settings.blindListen);
  renderStudy();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function renderStudyDone() {
  elStudyDock.classList.add('hidden');
  const summary = computeSummary(vocabData.words, state);
  const allNewLearned = summary.studied >= summary.total;

  elStudyStage.innerHTML = `
    <div class="done-card">
      <div class="done-icon">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
      </div>
      <h2 class="done-title">${activeThemeId ? '本组主题已刷完' : '今日刷词任务已完成'}</h2>
      <p class="done-desc">
        今天已累计刷词 <strong>${summary.todayReviewed}</strong> 次（新学 ${summary.todayNew} 词），已连续打卡 <strong>${summary.streak}</strong> 天。<br />
        碎片时间见好就收，记忆留在脑子里最稳。
      </p>
      <div class="done-actions">
        ${
          !allNewLearned
            ? `<button id="done-more-new" class="primary-reveal-btn" type="button">再加学 5 个新词</button>`
            : ''
        }
        ${
          summary.studied > 0
            ? `<button id="done-free-review" class="secondary-btn" type="button">巩固复习已学词（15词）</button>`
            : ''
        }
        <button id="done-go-library" class="secondary-btn" type="button">去词库挑选主题</button>
      </div>
    </div>
  `;

  document.getElementById('done-more-new')?.addEventListener('click', () => {
    activeThemeId = null;
    startStudySession({ extraNew: 5 });
  });
  document.getElementById('done-free-review')?.addEventListener('click', () => {
    startStudySession({ freeReview: true });
  });
  document.getElementById('done-go-library')?.addEventListener('click', () => {
    switchTab('library');
  });
}

function renderLibrary() {
  const q = libSearch.trim().toLowerCase();
  const filtered = vocabData.words.filter((w) => {
    if (libLevel !== 'all' && w.level !== libLevel) return false;
    const st = getWordStatus(state, w.id);
    if (libStatus !== 'all' && st !== libStatus) return false;
    if (q) {
      const hay = `${w.word} ${w.shortMeaning} ${w.chunk} ${w.coreImage}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    elLibraryList.innerHTML = `<div class="loading-state">没有匹配的词条，换个关键词或筛选条件试试。</div>`;
    return;
  }

  const byTheme = new Map();
  for (const w of filtered) {
    if (!byTheme.has(w.theme)) byTheme.set(w.theme, []);
    byTheme.get(w.theme).push(w);
  }

  const html = vocabData.themes
    .filter((t) => byTheme.has(t.id))
    .map((t) => {
      const words = byTheme.get(t.id);
      const isOpen = q.length > 0 || openThemes.has(t.id);
      const learnedInTheme = words.filter((w) => getWordStatus(state, w.id) !== 'new').length;
      const rowsHtml = isOpen
        ? `<div class="theme-words">
            ${words
              .map((w) => {
                const st = getWordStatus(state, w.id);
                return `
                  <div class="word-row" data-word-id="${esc(w.id)}">
                    <div class="word-row-left">
                      <div class="word-row-top">
                        <span class="word-row-en">${esc(w.word)}</span>
                        <span class="word-row-lvl">${esc(w.level)}</span>
                      </div>
                      <div class="word-row-zh">${esc(w.shortMeaning)} · ${esc(w.chunk)}</div>
                    </div>
                    <span class="status-dot status-${st}" title="${st}"></span>
                  </div>
                `;
              })
              .join('')}
          </div>`
        : '';

      return `
        <div class="theme-group">
          <div class="theme-group-header" data-toggle-theme="${esc(t.id)}">
            <div class="theme-group-info">
              <div class="theme-group-title">${esc(t.title)}</div>
              <div class="theme-group-sub">${esc(t.subtitle)} · ${learnedInTheme}/${words.length}</div>
            </div>
            <div class="theme-group-actions">
              <button class="mini-study-btn" data-study-theme="${esc(t.id)}" type="button">专刷</button>
            </div>
          </div>
          ${rowsHtml}
        </div>
      `;
    })
    .join('');

  elLibraryList.innerHTML = html;

  elLibraryList.querySelectorAll('[data-toggle-theme]').forEach((hdr) => {
    hdr.addEventListener('click', (e) => {
      if (e.target.closest('[data-study-theme]')) return;
      const tid = hdr.dataset.toggleTheme;
      if (openThemes.has(tid)) openThemes.delete(tid);
      else openThemes.add(tid);
      renderLibrary();
    });
  });

  elLibraryList.querySelectorAll('[data-study-theme]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      activeThemeId = btn.dataset.studyTheme;
      switchTab('study');
      startStudySession({ themeId: activeThemeId });
    });
  });

  elLibraryList.querySelectorAll('[data-word-id]').forEach((row) => {
    row.addEventListener('click', () => {
      const word = vocabData.words.find((w) => w.id === row.dataset.wordId);
      if (word) openWordSheet(word);
    });
  });
}

function openWordSheet(word) {
  const theme = themeMap.get(word.theme);
  elSheetMetaLabel.textContent = `${word.level} · ${theme?.title || ''}`;
  elSheetBody.innerHTML = renderBackContentHtml(word);
  elSheetBackdrop.classList.remove('hidden');
  elSheetBackdrop.setAttribute('aria-hidden', 'false');
  bindAudioButtons(elSheetBody);
}

function closeWordSheet() {
  audioPlayer.stop();
  elSheetBackdrop.classList.add('hidden');
  elSheetBackdrop.setAttribute('aria-hidden', 'true');
}

function renderProgress() {
  const s = computeSummary(vocabData.words, state);
  const l1Total = vocabData.meta.l1Count;
  const l2Total = vocabData.meta.l2Count;
  const l1Pct = Math.round((s.l1Studied / l1Total) * 100);
  const l2Pct = Math.round((s.l2Studied / l2Total) * 100);

  elProgressContent.innerHTML = `
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-value">${s.studied} <span style="font-size:14px;color:var(--ink-muted)">/ ${s.total}</span></div>
        <div class="stat-label">累计已学词</div>
      </div>
      <div class="stat-card">
        <div class="stat-value" style="color:var(--easy)">${s.mastered}</div>
        <div class="stat-label">已稳固掌握</div>
      </div>
      <div class="stat-card">
        <div class="stat-value" style="color:var(--good)">${s.dueToday}</div>
        <div class="stat-label">今日待复习</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${s.streak} 天</div>
        <div class="stat-label">连续刷词打卡</div>
      </div>
    </div>

    <div class="panel-card">
      <h3 class="panel-title">分层推进进度</h3>
      <div class="progress-bar-row">
        <div class="progress-bar-meta">
          <span>L1 高频激活 / 短语 / 熟词僻义</span>
          <span>${s.l1Studied} / ${l1Total} (${l1Pct}%)</span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${l1Pct}%"></div></div>
      </div>
      <div class="progress-bar-row">
        <div class="progress-bar-meta">
          <span>L2 职场正式 × 六级高频进阶</span>
          <span>${s.l2Studied} / ${l2Total} (${l2Pct}%)</span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${l2Pct}%"></div></div>
      </div>
    </div>

    <div class="panel-card">
      <h3 class="panel-title">刷词偏好</h3>

      <div class="setting-row">
        <div>
          <div class="setting-label">每日新词数</div>
          <div class="setting-sub">控制新词量，避免复习债堆积</div>
        </div>
        <div class="seg-group" data-setting="dailyNewLimit">
          ${[5, 10, 15, 20]
            .map((n) => `<button class="seg-btn ${state.settings.dailyNewLimit === n ? 'active' : ''}" data-val="${n}" type="button">${n}</button>`)
            .join('')}
        </div>
      </div>

      <div class="setting-row">
        <div>
          <div class="setting-label">刷词范围</div>
          <div class="setting-sub">默认先刷透 L1 激活词再进 L2</div>
        </div>
        <select id="setting-level-scope" class="setting-select">
          <option value="l1-first" ${state.settings.levelScope === 'l1-first' ? 'selected' : ''}>L1 优先</option>
          <option value="mixed" ${state.settings.levelScope === 'mixed' ? 'selected' : ''}>L1+L2 混刷</option>
          <option value="L1" ${state.settings.levelScope === 'L1' ? 'selected' : ''}>只刷 L1</option>
          <option value="L2" ${state.settings.levelScope === 'L2' ? 'selected' : ''}>只刷 L2</option>
        </select>
      </div>

      <div class="setting-row">
        <div>
          <div class="setting-label">听句猜义默认盲听</div>
          <div class="setting-sub">开启后默认隐藏英文，纯练耳朵</div>
        </div>
        <div class="seg-group" data-setting="blindListen">
          <button class="seg-btn ${!state.settings.blindListen ? 'active' : ''}" data-val="false" type="button">关闭</button>
          <button class="seg-btn ${state.settings.blindListen ? 'active' : ''}" data-val="true" type="button">开启</button>
        </div>
      </div>

      <div class="setting-row">
        <div>
          <div class="setting-label">界面外观</div>
          <div class="setting-sub">睡前刷词可切深色护眼</div>
        </div>
        <div class="seg-group" data-setting="themeMode">
          <button class="seg-btn ${state.settings.themeMode === 'light' ? 'active' : ''}" data-val="light" type="button">浅色</button>
          <button class="seg-btn ${state.settings.themeMode === 'dark' ? 'active' : ''}" data-val="dark" type="button">深色</button>
          <button class="seg-btn ${state.settings.themeMode === 'system' ? 'active' : ''}" data-val="system" type="button">自动</button>
        </div>
      </div>
    </div>

    <div class="panel-card">
      <h3 class="panel-title">离线音频与进度备份</h3>
      <div class="action-stack">
        <button id="btn-precache-audio" class="secondary-btn" type="button">Wi-Fi 一键离线缓存全量音频（约 23MB）</button>
        <div class="action-row-2">
          <button id="btn-export-json" class="secondary-btn" type="button">导出进度 JSON</button>
          <button id="btn-import-json" class="secondary-btn" type="button">导入恢复进度</button>
        </div>
        <button id="btn-reset-all" class="danger-btn" type="button">清空本机学习记录</button>
      </div>
    </div>
  `;

  elProgressContent.querySelectorAll('.seg-group').forEach((group) => {
    const key = group.dataset.setting;
    group.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        let val = btn.dataset.val;
        if (key === 'dailyNewLimit') val = Number(val);
        if (key === 'blindListen') val = val === 'true';
        state.settings[key] = val;
        saveState(state);
        if (key === 'themeMode') applyThemeMode();
        if (key === 'dailyNewLimit') startStudySession();
        renderProgress();
        showToast('设置已保存');
      });
    });
  });

  document.getElementById('setting-level-scope')?.addEventListener('change', (e) => {
    state.settings.levelScope = e.target.value;
    saveState(state);
    activeThemeId = null;
    startStudySession();
    showToast('已更新刷词范围');
  });

  document.getElementById('btn-precache-audio')?.addEventListener('click', precacheAllAudio);
  document.getElementById('btn-export-json')?.addEventListener('click', exportProgressJson);
  document.getElementById('btn-import-json')?.addEventListener('click', () => elImportInput.click());
  document.getElementById('btn-reset-all')?.addEventListener('click', () => {
    if (!window.confirm('确定清空本机所有刷词进度吗？建议先点上方导出备份。')) return;
    state = createEmptyState();
    saveState(state);
    applyThemeMode();
    startStudySession();
    renderProgress();
    showToast('已重置学习记录');
  });
}

async function precacheAllAudio(e) {
  const btn = e.currentTarget;
  if (!('caches' in window)) {
    showToast('当前浏览器不支持离线音频缓存');
    return;
  }
  btn.disabled = true;
  const urls = [];
  for (const w of vocabData.words) {
    urls.push(w.audio.word, w.audio.daily, w.audio.work, w.audio.cet6);
  }
  const cache = await caches.open('scene-vocab-audio-v1');
  let done = 0;
  let failed = 0;
  const batchSize = 12;

  for (let i = 0; i < urls.length; i += batchSize) {
    const batch = urls.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (url) => {
        try {
          const hit = await cache.match(url);
          if (!hit) {
            const resp = await fetch(url);
            if (resp.ok) await cache.put(url, resp);
            else failed += 1;
          }
        } catch {
          failed += 1;
        } finally {
          done += 1;
        }
      })
    );
    btn.textContent = `正在缓存离线音频… ${done} / ${urls.length}`;
  }

  btn.disabled = false;
  btn.textContent = failed === 0 ? '全量音频已离线就绪（点击校验）' : `已缓存 ${done - failed}/${urls.length} 条（点击补全）`;
  showToast(failed === 0 ? '全部 960 条音频已离线缓存，地铁无网可刷' : `部分音频未缓存（失败 ${failed} 条）`);
}

function exportProgressJson() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `scene-vocab-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('已导出进度备份文件');
}

function bindAudioButtons(container) {
  container.querySelectorAll('.js-play-audio').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const url = btn.dataset.url;
      const text = btn.dataset.text;
      audioPlayer.play(url, text, btn);
    });
  });
}

function switchTab(tab) {
  audioPlayer.stop();
  activeTab = tab;
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  document.getElementById(`view-${tab}`)?.classList.add('active');
  document.querySelectorAll('.nav-item').forEach((n) => {
    n.classList.toggle('active', n.dataset.tab === tab);
  });

  if (tab === 'study') {
    renderStudy();
  } else {
    elStudyDock.classList.add('hidden');
    updateTopBar();
    if (tab === 'library') renderLibrary();
    if (tab === 'progress') renderProgress();
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function bindGlobalEvents() {
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  elModeToggleBtn.addEventListener('click', () => {
    state.settings.recallMode = state.settings.recallMode === 'cloze' ? 'listen' : 'cloze';
    saveState(state);
    listenBlindLocal = Boolean(state.settings.blindListen);
    renderStudy();
    showToast(state.settings.recallMode === 'cloze' ? '已切换：挖空想词（练输出）' : '已切换：听句猜义（练输入）');
  });

  elSpeedToggleBtn.addEventListener('click', () => {
    state.settings.playbackRate = state.settings.playbackRate === 1.0 ? 0.85 : 1.0;
    audioPlayer.setRate(state.settings.playbackRate);
    saveState(state);
    updateTopBar();
    showToast(`语速已切为 ${state.settings.playbackRate}x`);
  });

  elThemeBannerClear.addEventListener('click', () => {
    activeThemeId = null;
    startStudySession();
  });

  elLibSearch.addEventListener('input', () => {
    libSearch = elLibSearch.value;
    elLibSearchClear.classList.toggle('hidden', !libSearch);
    renderLibrary();
  });

  elLibSearchClear.addEventListener('click', () => {
    libSearch = '';
    elLibSearch.value = '';
    elLibSearchClear.classList.add('hidden');
    renderLibrary();
  });

  document.getElementById('lib-level-filters').addEventListener('click', (e) => {
    const btn = e.target.closest('.filter-pill');
    if (!btn) return;
    libLevel = btn.dataset.level;
    document.querySelectorAll('#lib-level-filters .filter-pill').forEach((b) => b.classList.toggle('active', b === btn));
    renderLibrary();
  });

  document.getElementById('lib-status-filters').addEventListener('click', (e) => {
    const btn = e.target.closest('.filter-pill');
    if (!btn) return;
    libStatus = btn.dataset.status;
    document.querySelectorAll('#lib-status-filters .filter-pill').forEach((b) => b.classList.toggle('active', b === btn));
    renderLibrary();
  });

  elSheetCloseBtn.addEventListener('click', closeWordSheet);
  elSheetBackdrop.addEventListener('click', (e) => {
    if (e.target === elSheetBackdrop) closeWordSheet();
  });

  elImportInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed.records !== 'object') {
        throw new Error('invalid');
      }
      state = {
        ...createEmptyState(),
        ...parsed,
        settings: { ...createEmptyState().settings, ...(parsed.settings || {}) },
      };
      saveState(state);
      applyThemeMode();
      startStudySession();
      renderProgress();
      showToast('进度已恢复');
    } catch {
      showToast('备份文件格式不对，未导入');
    } finally {
      elImportInput.value = '';
    }
  });

  // Keyboard shortcuts for desktop testing
  document.addEventListener('keydown', (e) => {
    if (activeTab !== 'study' || !elSheetBackdrop.classList.contains('hidden')) return;
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.code === 'Space' && !isRevealed && sessionQueue[sessionCursor]) {
      e.preventDefault();
      revealCard();
    } else if (isRevealed) {
      if (e.key === '1') handleRating('again');
      if (e.key === '2') handleRating('good');
      if (e.key === '3') handleRating('easy');
    }
  });

  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (state.settings.themeMode === 'system') applyThemeMode();
    });
  }
}

async function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('./sw.js');
    } catch {
      // ignore on non-HTTPS dev origins if unsupported
    }
  }
}

async function init() {
  applyThemeMode();
  audioPlayer.setRate(state.settings.playbackRate || 1.0);
  bindGlobalEvents();

  try {
    const resp = await fetch('./data/vocab.json');
    vocabData = await resp.json();
    themeMap = new Map(vocabData.themes.map((t) => [t.id, t]));
    startStudySession();
    registerServiceWorker();
  } catch (err) {
    elStudyStage.innerHTML = `<div class="loading-state">词库加载失败，请刷新重试。</div>`;
  }
}

init();
