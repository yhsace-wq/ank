// Picks the next card and turns it into a question (multiple choice, typed, or flip).
import { tx, getAll, kvGet } from './db.js';
import { NEW_BASE } from './queue.js';

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function startOfDay(now = Date.now()) {
  const d = new Date(now);
  d.setHours(4, 0, 0, 0); // Anki's default day rollover is 4am.
  if (d.getTime() > now) d.setDate(d.getDate() - 1);
  return d.getTime();
}

export async function newCardsToday() {
  const since = startOfDay();
  return tx('reviews', 'readonly', (s) => new Promise((resolve) => {
    let n = 0;
    const r = s.index('ts').openCursor(IDBKeyRange.lowerBound(since));
    r.onsuccess = () => {
      const c = r.result;
      if (!c) return resolve(n);
      if (c.value.wasNew) n++;
      c.continue();
    };
  }));
}

/** Walk the `due` index from `range`, returning up to `limit` cards that pass `ok`. */
function scan(range, limit, ok) {
  return tx('cards', 'readonly', (s) => new Promise((resolve) => {
    const out = [];
    const r = s.index('due').openCursor(range);
    r.onsuccess = () => {
      const c = r.result;
      if (!c || out.length >= limit) return resolve(out);
      if (ok(c.value)) out.push(c.value);
      c.continue();
    };
  }));
}

/**
 * Choose what to ask next: an overdue review, else a new card (within today's limit),
 * else the review that's coming up soonest. Returns null when no decks are enabled.
 */
export async function pickNextCard({ exclude = new Set(), now = Date.now() } = {}) {
  const decks = await getAll('decks');
  const enabled = new Set(decks.filter((d) => d.enabled).map((d) => d.id));
  if (enabled.size === 0) return null;
  const ok = (c) => enabled.has(c.deckId) && !c.suspended && !exclude.has(c.id);

  const due = await scan(IDBKeyRange.upperBound(now), 15, ok);
  if (due.length) return due[Math.floor(Math.random() * Math.min(due.length, 8))];

  const newPerDay = await kvGet('newPerDay', 20);
  const fresh = await scan(IDBKeyRange.lowerBound(NEW_BASE), 1, ok);
  if (fresh.length && (await newCardsToday()) < newPerDay) return fresh[0];

  const ahead = await scan(IDBKeyRange.bound(now, NEW_BASE, false, true), 1, ok);
  if (ahead.length) return ahead[0];
  return fresh[0] || null;
}

export async function dueCounts(now = Date.now()) {
  const decks = await getAll('decks');
  const counts = Object.fromEntries(decks.map((d) => [d.id, { due: 0, fresh: 0, total: 0 }]));
  await tx('cards', 'readonly', (s) => new Promise((resolve) => {
    const r = s.openCursor();
    r.onsuccess = () => {
      const c = r.result;
      if (!c) return resolve();
      const v = c.value;
      const k = counts[v.deckId];
      if (k && !v.suspended) {
        k.total++;
        if (v.due >= NEW_BASE) k.fresh++;
        else if (v.due <= now) k.due++;
      }
      c.continue();
    };
  }));
  return counts;
}

// ---- distractors for multiple choice ----------------------------------------

function shape(s) {
  if (/^[\d.,\s%-]+$/.test(s)) return 'num';
  if (s.split(/\s+/).length > 3) return 'long';
  return 'word';
}

async function sampleGroup(groupKey, excludeId, want = 60) {
  return tx('cards', 'readonly', (s) => new Promise((resolve) => {
    const idx = s.index('groupKey');
    const countReq = idx.count(groupKey);
    countReq.onsuccess = () => {
      const total = countReq.result;
      const skip = total > want ? Math.floor(Math.random() * (total - want)) : 0;
      const out = [];
      let skipped = false;
      const r = idx.openCursor(IDBKeyRange.only(groupKey));
      r.onsuccess = () => {
        const c = r.result;
        if (!c || out.length >= want) return resolve(out);
        if (!skipped && skip > 0) {
          skipped = true;
          c.advance(skip);
          return;
        }
        if (c.value.id !== excludeId && c.value.answerKey) out.push(c.value.answerKey);
        c.continue();
      };
    };
  }));
}

export function pickDistractors(correct, pool, n = 3) {
  const norm = (s) => s.trim().toLowerCase();
  const seen = new Set([norm(correct)]);
  const unique = [];
  for (const p of shuffle([...pool])) {
    if (!seen.has(norm(p))) {
      seen.add(norm(p));
      unique.push(p);
    }
  }
  const sh = shape(correct);
  // Prefer options that look like the right answer (same kind, similar length) so it isn't guessable.
  unique.sort((a, b) => {
    const sa = (shape(a) === sh ? 0 : 1000) + Math.abs(a.length - correct.length);
    const sb = (shape(b) === sh ? 0 : 1000) + Math.abs(b.length - correct.length);
    return sa - sb;
  });
  return unique.slice(0, n);
}

/**
 * Build a question for a card.
 * mode: 'auto' | 'mcq' | 'typed' | 'flip'
 */
export async function buildQuestion(card, mode = 'auto') {
  if (!card.answerKey || mode === 'flip') return { kind: 'flip', card };
  if (mode === 'typed' || (mode === 'auto' && card.typeAnswer)) return { kind: 'typed', card };
  const pool = await sampleGroup(card.groupKey, card.id);
  const distractors = pickDistractors(card.answerKey, pool);
  if (distractors.length < 3) return mode === 'mcq' || mode === 'auto' ? { kind: card.answerKey.length <= 40 ? 'typed' : 'flip', card } : { kind: 'flip', card };
  const options = shuffle([card.answerKey, ...distractors]);
  return { kind: 'mcq', card, options, correctIndex: options.indexOf(card.answerKey) };
}

// ---- typed answers ----------------------------------------------------------

function normalizeAnswer(s) {
  return String(s)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(the|a|an)\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function levenshtein(a, b) {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

/** 'exact' | 'close' | 'wrong'. Close = small typos, still counts as right. */
export function checkTyped(input, answerKey) {
  const a = normalizeAnswer(input);
  const alternatives = String(answerKey).split(/\s*(?:,|;|\/|\bor\b)\s*/).map(normalizeAnswer).filter(Boolean);
  const full = normalizeAnswer(answerKey);
  if (!a) return 'wrong';
  if (a === full || alternatives.includes(a)) return 'exact';
  const targets = [full, ...alternatives];
  for (const t of targets) {
    const allowed = Math.max(1, Math.floor(t.length * 0.2));
    if (t.length >= 4 && levenshtein(a, t) <= allowed) return 'close';
  }
  return 'wrong';
}

// ---- built-in fallback when you have no decks yet -------------------------------

export function mentalMathQuestion() {
  const r = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));
  const kinds = [
    () => {
      const a = r(12, 49), b = r(3, 9);
      return [`${a} × ${b}`, a * b];
    },
    () => {
      const a = r(120, 999), b = r(110, 899);
      return [`${a} + ${b}`, a + b];
    },
    () => {
      const b = r(3, 12), q = r(7, 25);
      return [`${b * q} ÷ ${b}`, q];
    },
    () => {
      const a = r(300, 999), b = r(101, 299);
      return [`${a} − ${b}`, a - b];
    },
  ];
  const [prompt, ans] = kinds[r(0, kinds.length - 1)]();
  const opts = new Set([ans]);
  while (opts.size < 4) opts.add(ans + r(-3, 3) * (Math.random() < 0.5 ? 1 : 10) || ans + 1);
  const options = shuffle([...opts].map(String));
  return {
    kind: 'mcq',
    card: { id: 'math', q: `<div style="font-size:2em;text-align:center">${prompt} = ?</div>`, a: `<div style="font-size:2em;text-align:center">${prompt} = ${ans}</div>`, answerKey: String(ans), builtin: true },
    options,
    correctIndex: options.indexOf(String(ans)),
  };
}
