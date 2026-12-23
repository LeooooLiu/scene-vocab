const STORAGE_KEY = 'scene_vocab_state_v1';
const DAY_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_SETTINGS = {
  dailyNewLimit: 10,
  levelScope: 'l1-first', // 'l1-first' | 'mixed' | 'L1' | 'L2'
  recallMode: 'cloze', // 'cloze' | 'listen'
  blindListen: false,
  playbackRate: 1.0,
  themeMode: 'system', // 'light' | 'dark' | 'system'
};

export function todayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function endOfTodayMs(date = new Date()) {
  const end = new Date(date);
  end.setHours(23, 59, 59, 999);
  return end.getTime();
}

export function createEmptyState() {
  return {
    version: 1,
    settings: { ...DEFAULT_SETTINGS },
    records: {}, // wordId -> { status, reps, intervalDays, ease, dueAt, lapses, lastRating, lastReviewedAt }
    dailyStats: {}, // YYYY-MM-DD -> { reviewed, newLearned }
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyState();
    const parsed = JSON.parse(raw);
    return {
      version: 1,
      settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
      records: parsed.records || {},
      dailyStats: parsed.dailyStats || {},
    };
  } catch {
    return createEmptyState();
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors gracefully
  }
}

export function getWordStatus(state, wordId) {
  const rec = state.records[wordId];
  return rec ? rec.status : 'new';
}

export function previewNextInterval(record, rating) {
  const prevReps = record ? record.reps : 0;
  const prevInterval = record ? record.intervalDays : 0;
  const prevEase = record ? record.ease : 2.3;

  if (rating === 'again') {
    return {
      reps: 0,
      intervalDays: 1,
      ease: Math.max(1.3, Number((prevEase - 0.2).toFixed(2))),
      status: 'learning',
      label: '稍后再见',
    };
  }

  if (rating === 'good') {
    let nextDays;
    if (prevReps === 0) nextDays = 1;
    else if (prevReps === 1) nextDays = 3;
    else if (prevReps === 2) nextDays = 7;
    else nextDays = Math.min(90, Math.round(prevInterval * prevEase));

    return {
      reps: prevReps + 1,
      intervalDays: nextDays,
      ease: prevEase,
      status: nextDays >= 14 ? 'mastered' : 'review',
      label: nextDays === 1 ? '明天复习' : `${nextDays}天后`,
    };
  }

  // easy
  let nextDays;
  if (prevReps === 0) nextDays = 4;
  else if (prevReps === 1) nextDays = 9;
  else nextDays = Math.min(120, Math.round(Math.max(prevInterval, 4) * prevEase * 1.25));

  return {
    reps: prevReps + 1,
    intervalDays: nextDays,
    ease: Math.min(2.8, Number((prevEase + 0.15).toFixed(2))),
    status: nextDays >= 14 ? 'mastered' : 'review',
    label: `${nextDays}天后`,
  };
}

export function applyReview(state, wordId, rating) {
  const now = Date.now();
  const prev = state.records[wordId];
  const wasNew = !prev;
  const next = previewNextInterval(prev, rating);

  const dueDate = new Date(now + next.intervalDays * DAY_MS);
  dueDate.setHours(4, 0, 0, 0);

  state.records[wordId] = {
    status: next.status,
    reps: next.reps,
    intervalDays: next.intervalDays,
    ease: next.ease,
    dueAt: dueDate.getTime(),
    lapses: (prev ? prev.lapses : 0) + (rating === 'again' ? 1 : 0),
    lastRating: rating,
    lastReviewedAt: now,
  };

  const tk = todayKey();
  if (!state.dailyStats[tk]) {
    state.dailyStats[tk] = { reviewed: 0, newLearned: 0 };
  }
  state.dailyStats[tk].reviewed += 1;
  if (wasNew) {
    state.dailyStats[tk].newLearned += 1;
  }

  saveState(state);
  return { wasNew, next };
}

export function buildStudyQueue(vocabWords, state, { themeId = null, extraNew = 0, freeReview = false } = {}) {
  const endToday = endOfTodayMs();
  const tk = todayKey();
  const learnedToday = state.dailyStats[tk]?.newLearned || 0;
  const scope = state.settings.levelScope;

  let pool = vocabWords;
  if (themeId) {
    pool = vocabWords.filter((w) => w.theme === themeId);
  } else if (scope === 'L1') {
    pool = vocabWords.filter((w) => w.level === 'L1');
  } else if (scope === 'L2') {
    pool = vocabWords.filter((w) => w.level === 'L2');
  }

  if (freeReview) {
    const studied = pool
      .filter((w) => Boolean(state.records[w.id]))
      .sort((a, b) => (state.records[a.id].dueAt || 0) - (state.records[b.id].dueAt || 0));
    return studied.slice(0, 15).map((w) => ({ word: w, kind: 'review' }));
  }

  // Due reviews first (most overdue / lowest ease first)
  const dueReviews = pool
    .filter((w) => {
      const rec = state.records[w.id];
      return rec && rec.dueAt <= endToday;
    })
    .sort((a, b) => {
      const ra = state.records[a.id];
      const rb = state.records[b.id];
      if (ra.status === 'learning' && rb.status !== 'learning') return -1;
      if (rb.status === 'learning' && ra.status !== 'learning') return 1;
      return ra.dueAt - rb.dueAt;
    });

  // New words up to daily limit (or theme practice up to 12)
  const remainingNewQuota = themeId
    ? 12
    : Math.max(0, state.settings.dailyNewLimit - learnedToday) + extraNew;

  let newCandidates = pool.filter((w) => !state.records[w.id]);
  if (!themeId && scope === 'l1-first') {
    const l1 = newCandidates.filter((w) => w.level === 'L1');
    const l2 = newCandidates.filter((w) => w.level === 'L2');
    newCandidates = [...l1, ...l2];
  } else if (!themeId && scope === 'mixed') {
    const l1 = newCandidates.filter((w) => w.level === 'L1');
    const l2 = newCandidates.filter((w) => w.level === 'L2');
    const interleaved = [];
    const maxLen = Math.max(l1.length, l2.length);
    for (let i = 0; i < maxLen; i++) {
      if (l1[i]) interleaved.push(l1[i]);
      if (l2[i]) interleaved.push(l2[i]);
    }
    newCandidates = interleaved;
  }

  const chosenNew = newCandidates.slice(0, remainingNewQuota);

  const queue = [
    ...dueReviews.map((w) => ({ word: w, kind: 'review' })),
    ...chosenNew.map((w) => ({ word: w, kind: 'new' })),
  ];
  return queue;
}

export function computeSummary(vocabWords, state) {
  const endToday = endOfTodayMs();
  let mastered = 0;
  let review = 0;
  let learning = 0;
  let dueToday = 0;
  let l1Studied = 0;
  let l2Studied = 0;

  for (const w of vocabWords) {
    const rec = state.records[w.id];
    if (!rec) continue;
    if (w.level === 'L1') l1Studied += 1;
    else l2Studied += 1;

    if (rec.status === 'mastered') mastered += 1;
    else if (rec.status === 'learning') learning += 1;
    else review += 1;

    if (rec.dueAt <= endToday) dueToday += 1;
  }

  // Compute current streak
  let streak = 0;
  const cursor = new Date();
  for (let i = 0; i < 365; i++) {
    const key = todayKey(cursor);
    const stat = state.dailyStats[key];
    if (stat && stat.reviewed > 0) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    } else if (i === 0) {
      // Allow streak to keep counting from yesterday if user hasn't reviewed yet today
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }

  const tk = todayKey();
  const todayReviewed = state.dailyStats[tk]?.reviewed || 0;
  const todayNew = state.dailyStats[tk]?.newLearned || 0;

  return {
    total: vocabWords.length,
    studied: mastered + review + learning,
    mastered,
    review,
    learning,
    dueToday,
    l1Studied,
    l2Studied,
    streak,
    todayReviewed,
    todayNew,
  };
}
