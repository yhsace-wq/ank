import { openDb, get, getAll, put, putMany, del, kvGet, kvSet, deleteDeck, getAllByIndex, requestPersistence, tx } from './db.js';
import { importApkg } from './importer.js';
import { pickNextCard, buildQuestion, checkTyped, mentalMathQuestion, dueCounts } from './quiz.js';
import { grade, previewIntervals, Rating } from './sched.js';

const root = document.getElementById('view');

// Inside the native iPhone app, the lock is handled by Screen Time instead of Shortcuts.
const NATIVE = Boolean(window.webkit?.messageHandlers?.gate);
function native(msg) {
  if (NATIVE) window.webkit.messageHandlers.gate.postMessage(msg);
}

const DEFAULTS = {
  unlockMinutes: 5,
  requiredCorrect: 1,
  answerMode: 'auto',
  newPerDay: 20,
  retention: 0.9,
  unlockShortcut: 'Study Unlock',
};

const APP_SCHEMES = {
  instagram: 'instagram://',
  tiktok: 'tiktok://',
  youtube: 'youtube://',
  x: 'twitter://',
  twitter: 'twitter://',
  reddit: 'reddit://',
  facebook: 'fb://',
  snapchat: 'snapchat://',
  threads: 'barcelona://',
  pinterest: 'pinterest://',
  linkedin: 'linkedin://',
  discord: 'discord://',
  netflix: 'nflx://',
};

async function settings() {
  const out = {};
  for (const [k, v] of Object.entries(DEFAULTS)) out[k] = await kvGet(k, v);
  return out;
}

// ---- helpers ------------------------------------------------------------------

function h(strings, ...values) {
  return strings.reduce((acc, s, i) => acc + s + (i < values.length ? values[i] : ''), '');
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2200);
}
const APP_NAMES = { tiktok: 'TikTok', youtube: 'YouTube', x: 'X', linkedin: 'LinkedIn' };
function appLabel(app) {
  if (!app) return 'your app';
  if (app.includes('://')) return 'your app';
  return APP_NAMES[app.toLowerCase()] || app.charAt(0).toUpperCase() + app.slice(1);
}
function dayKey(ts = Date.now()) {
  const d = new Date(ts - 4 * 3600000); // day rolls over at 4am
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

let SQLPromise = null;
function getSQL() {
  if (!SQLPromise) SQLPromise = window.initSqlJs({ locateFile: (f) => `vendor/${f}` });
  return SQLPromise;
}

// ---- card rendering (sandboxed iframe so deck CSS/JS can't break the app) ------

const mediaCache = new Map();
async function mediaDataUrl(deckId, name) {
  const key = `${deckId}/${name}`;
  if (mediaCache.has(key)) return mediaCache.get(key);
  const rec = await get('media', key);
  if (!rec) return null;
  const url = await new Promise((resolve) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.readAsDataURL(rec.blob || new Blob([rec.data], { type: rec.type }));
  });
  if (mediaCache.size > 200) mediaCache.clear();
  mediaCache.set(key, url);
  return url;
}

async function inlineMedia(html, deckId) {
  if (!deckId) return html;
  const names = new Set();
  for (const m of html.matchAll(/\bsrc\s*=\s*["']([^"']+)["']/gi)) if (!/^(data:|https?:|blob:)/i.test(m[1])) names.add(m[1]);
  for (const m of html.matchAll(/\[sound:([^\]]+)\]/g)) names.add(m[1]);
  const urls = {};
  for (const n of names) {
    let decoded = n;
    try {
      decoded = decodeURIComponent(n);
    } catch {}
    urls[n] = (await mediaDataUrl(deckId, decoded.replace(/&amp;/g, '&'))) || (await mediaDataUrl(deckId, n));
  }
  return html
    .replace(/(\bsrc\s*=\s*["'])([^"']+)(["'])/gi, (all, a, n, b) => (urls[n] ? a + urls[n] + b : all))
    .replace(/\[sound:([^\]]+)\]/g, (_, n) => (urls[n] ? `<audio controls preload="none" src="${urls[n]}"></audio>` : ''));
}

let frameSeq = 0;
window.addEventListener('message', (e) => {
  const d = e.data;
  if (d && d.gateFrame) {
    const f = document.querySelector(`iframe[data-frame="${d.gateFrame}"]`);
    if (f) f.style.height = `${Math.min(Math.max(d.h, 60), 2000)}px`;
  }
});

async function cardFrame(html, card) {
  const nt = card.ntKey ? await get('notetypes', card.ntKey) : null;
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const body = await inlineMedia(html, card.deckId);
  const id = `f${++frameSeq}`;
  const doc = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="${dark ? 'dark' : 'light'}">
<style>
:root{color-scheme:${dark ? 'dark' : 'light'}}
html,body{margin:0;padding:0;background:transparent}
body{padding:18px 16px;font:18px/1.5 -apple-system,system-ui,sans-serif;color:${dark ? '#eef0f4' : '#15181e'};word-wrap:break-word}
img{max-width:100%;height:auto}
.cloze{font-weight:bold;color:${dark ? '#8fb0ff' : '#1e4fd6'}}
hr#answer{border:0;border-top:1px solid ${dark ? '#333a46' : '#d9dce2'};margin:16px 0}
a.hint{color:${dark ? '#8fb0ff' : '#1e4fd6'}}
</style><style>${nt?.css || '.card{text-align:center}'}</style>
<style>.card{background:transparent!important;${dark ? 'color:#eef0f4!important;' : ''}}</style>
</head><body class="card${dark ? ' nightMode night_mode' : ''}">${body}
<script>(function(){var p=function(){parent.postMessage({gateFrame:${JSON.stringify(id)},h:Math.ceil(document.body.getBoundingClientRect().height)},'*')};
window.addEventListener('load',p);if(window.ResizeObserver)new ResizeObserver(p).observe(document.body);setTimeout(p,50);setTimeout(p,500);})();</script>
</body></html>`;
  const f = document.createElement('iframe');
  f.className = 'card';
  f.dataset.frame = id;
  f.setAttribute('sandbox', 'allow-scripts');
  f.srcdoc = doc;
  return f;
}

// ---- stats & logging ----------------------------------------------------------

async function logReview(card, rating, correct, context, wasNew) {
  await put('reviews', { ts: Date.now(), cardId: card.id, rating, correct, context, wasNew });
}

async function recordUnlock(app) {
  const log = await kvGet('unlockLog', []);
  log.push({ ts: Date.now(), app: app || '' });
  const cutoff = Date.now() - 60 * 86400000;
  await kvSet('unlockLog', log.filter((x) => x.ts > cutoff));
}

async function todayStats() {
  const since = (() => {
    const d = new Date();
    d.setHours(4, 0, 0, 0);
    if (d > new Date()) d.setDate(d.getDate() - 1);
    return d.getTime();
  })();
  const reviews = await tx('reviews', 'readonly', (s) => new Promise((resolve) => {
    const out = [];
    const r = s.index('ts').openCursor(IDBKeyRange.lowerBound(since - 60 * 86400000));
    r.onsuccess = () => {
      const c = r.result;
      if (!c) return resolve(out);
      out.push(c.value);
      c.continue();
    };
  }));
  const today = reviews.filter((r) => r.ts >= since);
  const unlocks = (await kvGet('unlockLog', [])).filter((u) => u.ts >= since).length;
  const correct = today.filter((r) => r.correct).length;
  // Streak: consecutive days (ending today or yesterday) with at least one review.
  const days = new Set(reviews.map((r) => dayKey(r.ts)));
  let streak = 0;
  let t = Date.now();
  if (!days.has(dayKey(t))) t -= 86400000;
  while (days.has(dayKey(t))) {
    streak++;
    t -= 86400000;
  }
  return { reviews: today.length, accuracy: today.length ? Math.round((100 * correct) / today.length) : null, unlocks, streak };
}

// ---- the question session (used by both the gate and free study) -----------------

async function runSession({ container, required = Infinity, onComplete, context }) {
  const s = await settings();
  let correctCount = 0;
  const seen = new Set();

  const progress = () =>
    Number.isFinite(required) && required > 1
      ? `<div class="progress">${Array.from({ length: required }, (_, i) => `<i class="${i < correctCount ? 'done' : ''}"></i>`).join('')}</div>`
      : '';

  async function next() {
    let card = await pickNextCard({ exclude: seen });
    let question;
    if (!card) {
      if ((await getAll('decks')).length === 0 || context === 'gate') question = mentalMathQuestion();
      else {
        container.innerHTML = `<div class="empty"><div style="font-size:42px">🎉</div><h2>All caught up</h2><p class="muted">No more cards for now.</p><a class="btn primary" href="#/">Home</a></div>`;
        return;
      }
    } else {
      seen.add(card.id);
      question = await buildQuestion(card, s.answerMode);
    }
    card = question.card;
    const wasNew = card.srs?.state === 0;

    container.innerHTML = progress();
    const qFrame = await cardFrame(card.q, card);
    container.appendChild(qFrame);
    const area = document.createElement('div');
    container.appendChild(area);

    const finish = async (rating, correct) => {
      if (!card.builtin) {
        const updated = grade(card, rating, Date.now(), s.retention);
        await put('cards', updated);
        await logReview(card, rating, correct, context, wasNew);
      } else {
        await logReview(card, rating, correct, context, false);
      }
      if (correct) correctCount++;
    };

    const showAnswerAndContinue = async (correct, extraHtml = '') => {
      const aFrame = await cardFrame(card.a, card);
      qFrame.replaceWith(aFrame);
      const doneNow = correct && correctCount >= required;
      area.insertAdjacentHTML(
        'beforeend',
        h`${extraHtml}
        <div class="row" style="margin-top:14px">
          ${card.builtin ? '' : `<button class="star ${card.starred ? 'on' : ''}" data-act="star" aria-label="Star">★</button>`}
          <button class="primary grow" data-act="next">${doneNow ? 'Unlock' : 'Next'}</button>
        </div>`,
      );
      area.querySelector('[data-act=star]')?.addEventListener('click', async (e) => {
        const cur = await get('cards', card.id);
        cur.starred = cur.starred ? 0 : 1;
        await put('cards', cur);
        e.currentTarget.classList.toggle('on', Boolean(cur.starred));
        toast(cur.starred ? 'Starred' : 'Unstarred');
      });
      area.querySelector('[data-act=next]').addEventListener('click', () => (doneNow ? onComplete() : next()));
      container.querySelector('.progress')?.replaceWith(Object.assign(document.createElement('div'), { innerHTML: progress() }).firstChild);
    };

    if (question.kind === 'mcq') {
      area.innerHTML = `<div class="options">${question.options.map((o, i) => `<button data-i="${i}">${esc(o)}</button>`).join('')}</div>`;
      const startedAt = Date.now();
      area.querySelectorAll('.options button').forEach((b) =>
        b.addEventListener('click', async () => {
          const i = Number(b.dataset.i);
          const correct = i === question.correctIndex;
          area.querySelectorAll('.options button').forEach((x) => (x.disabled = true));
          area.querySelectorAll('.options button')[question.correctIndex].classList.add('correct');
          if (!correct) b.classList.add('wrong');
          const fast = Date.now() - startedAt < 4000;
          await finish(correct ? (fast && card.srs?.state === 2 ? Rating.Easy : Rating.Good) : Rating.Again, correct);
          await showAnswerAndContinue(correct, correct ? '' : `<div class="result bad">Not quite. It'll come back soon.</div>`);
        }),
      );
    } else if (question.kind === 'typed') {
      area.innerHTML = h`<form class="row" style="margin-top:14px"><input class="grow" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Type the answer"><button class="primary">Check</button></form>
        <button class="ghost block" data-act="idk">I don't know</button>`;
      const form = area.querySelector('form');
      const input = form.querySelector('input');
      setTimeout(() => input.focus(), 50);
      const submit = async (value) => {
        const verdict = checkTyped(value, card.answerKey);
        const correct = verdict !== 'wrong';
        area.innerHTML = '';
        await finish(verdict === 'exact' ? Rating.Good : verdict === 'close' ? Rating.Hard : Rating.Again, correct);
        const msg = verdict === 'exact' ? `<div class="result good">Correct</div>` : verdict === 'close' ? `<div class="result good">Close enough: <b>${esc(card.answerKey)}</b></div>` : `<div class="result bad">You typed “${esc(value || '…')}”. Answer: <b>${esc(card.answerKey)}</b></div>`;
        await showAnswerAndContinue(correct, msg);
      };
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        submit(input.value);
      });
      area.querySelector('[data-act=idk]').addEventListener('click', () => submit(''));
    } else {
      area.innerHTML = `<button class="primary block" style="margin-top:14px" data-act="show">Show answer</button>`;
      area.querySelector('[data-act=show]').addEventListener('click', async () => {
        const aFrame = await cardFrame(card.a, card);
        qFrame.replaceWith(aFrame);
        const iv = previewIntervals(card, Date.now(), s.retention);
        area.innerHTML = h`<p class="muted small" style="margin-top:12px;text-align:center">Be honest: “Again” won't count toward unlocking.</p>
          <div class="grades">
            <button class="again" data-r="${Rating.Again}">Again<small>${iv[Rating.Again]}</small></button>
            <button class="hard" data-r="${Rating.Hard}">Hard<small>${iv[Rating.Hard]}</small></button>
            <button class="good" data-r="${Rating.Good}">Good<small>${iv[Rating.Good]}</small></button>
            <button class="easy" data-r="${Rating.Easy}">Easy<small>${iv[Rating.Easy]}</small></button>
          </div>`;
        area.querySelectorAll('.grades button').forEach((b) =>
          b.addEventListener('click', async () => {
            const r = Number(b.dataset.r);
            const correct = r !== Rating.Again;
            await finish(r, correct);
            area.innerHTML = '';
            // The answer is already showing; go straight on.
            if (correct && correctCount >= required) onComplete();
            else next();
          }),
        );
      });
    }
  }
  await next();
}

// ---- pages --------------------------------------------------------------------

async function pageHome(_params, view) {
  const [st, decks, counts] = await Promise.all([todayStats(), getAll('decks'), dueCounts()]);
  const due = decks.filter((d) => d.enabled).reduce((n, d) => n + (counts[d.id]?.due || 0), 0);
  const configured = await kvGet('setupDone', false);
  view.innerHTML = h`
    <h1>Study Gate</h1>
    <p class="muted">Your phone habit, turned into reps.</p>
    <div class="stats">
      <div class="stat"><b>${st.reviews}</b><span>cards today</span></div>
      <div class="stat"><b>${st.unlocks}</b><span>unlocks earned</span></div>
      <div class="stat"><b>${st.streak}</b><span>day streak</span></div>
    </div>
    ${st.accuracy !== null ? `<p class="muted small" style="text-align:center">${st.accuracy}% correct today</p>` : ''}
    <a class="btn primary block" href="#/study" style="margin-top:12px">Study now${due ? ` · ${due} due` : ''}</a>
    ${decks.length === 0 ? `<div class="panel"><b>Add your first deck</b><p class="muted small">Import an Anki .apkg file. Until then, the gate asks quick mental-math questions.</p><a class="btn block" href="#/decks">Import a deck</a></div>` : ''}
    ${NATIVE ? `<a class="btn block" href="#/lock" style="margin-top:12px">🔒 Choose apps to lock</a>` : !configured ? `<div class="panel"><b>Set up the app lock</b><p class="muted small">A 5-minute Shortcuts setup makes Instagram, TikTok and others send you here first.</p><a class="btn block" href="#/setup">Set up blocking</a></div>` : `<p style="text-align:center"><a class="small" href="#/setup">Blocking setup guide</a></p>`}
  `;
}

async function pageGate(params, view) {
  document.body.classList.add('gate-mode');
  const s = await settings();
  const app = params.get('app') || '';
  const until = await kvGet('unlockedUntil', 0);
  if (until > Date.now() && !params.get('again') && !NATIVE) {
    return showUnlocked(view, app, s, Math.ceil((until - Date.now()) / 60000), true);
  }
  view.innerHTML = h`<div class="gate-head"><div class="lock">🔒</div><h1 style="font-size:22px">Answer ${s.requiredCorrect === 1 ? 'one card' : `${s.requiredCorrect} cards`} to open ${esc(appLabel(app))}</h1></div><div id="session"></div>
    <p style="text-align:center;margin-top:24px"><a class="small muted" href="#/">Not now</a></p>`;
  await runSession({
    container: view.querySelector('#session'),
    required: s.requiredCorrect,
    context: 'gate',
    onComplete: async () => {
      await recordUnlock(app);
      await kvSet('unlockedUntil', Date.now() + s.unlockMinutes * 60000);
      native({ type: 'unlocked', minutes: s.unlockMinutes });
      showUnlocked(view, app, s, s.unlockMinutes, false);
    },
  });
}

function unlockUrl(app, minutes, s) {
  const target = app ? (app.includes('://') ? app : APP_SCHEMES[app.toLowerCase()] || `${app.toLowerCase()}://`) : '';
  return `shortcuts://run-shortcut?name=${encodeURIComponent(s.unlockShortcut)}&input=text&text=${encodeURIComponent(`${minutes}\n${target}`)}`;
}

function showUnlocked(view, app, s, minutes, already) {
  if (NATIVE) {
    view.innerHTML = h`<div class="unlocked">
      <div class="big">🔓</div>
      <h1>${already ? 'Still unlocked' : 'Unlocked'}</h1>
      <p class="muted">Your apps are open for ${minutes} minute${minutes === 1 ? '' : 's'}. Swipe back to where you were.</p>
      <a class="btn block" style="margin-top:20px" href="#/study">Keep studying instead</a>
    </div>`;
    return;
  }
  view.innerHTML = h`<div class="unlocked">
    <div class="big">🔓</div>
    <h1>${already ? 'Still unlocked' : 'Unlocked'}</h1>
    <p class="muted">${esc(appLabel(app))} is open for ${minutes} minute${minutes === 1 ? '' : 's'}. Then the gate comes back.</p>
    <a class="btn primary block" style="margin-top:22px" href="${esc(unlockUrl(app, minutes, s))}">Open ${esc(appLabel(app))}</a>
    <p class="muted small" style="margin-top:14px">Safari may ask to open Shortcuts. Tap Open.</p>
    <a class="btn block" style="margin-top:20px" href="#/study">Keep studying instead</a>
  </div>`;
}

async function pageStudy(_params, view) {
  view.innerHTML = `<div class="row"><h1 class="grow">Study</h1><a class="btn" href="#/">Done</a></div><div id="session"></div>`;
  await runSession({ container: view.querySelector('#session'), context: 'study', onComplete: () => {} });
}

async function pageDecks(_params, view) {
  const [decks, counts] = await Promise.all([getAll('decks'), dueCounts()]);
  decks.sort((a, b) => a.name.localeCompare(b.name));
  view.innerHTML = h`
    <h1>Decks</h1>
    <label class="btn primary block" style="margin-top:12px">Import Anki deck (.apkg)<input id="file" type="file" accept=".apkg,.colpkg,application/zip,application/octet-stream" hidden></label>
    <p class="muted small">In Anki: File › Export › “Anki Deck Package (.apkg)”, include media and scheduling. Save it to Files or iCloud Drive, then pick it here. Re-importing a deck updates it and keeps your progress.</p>
    <div id="importStatus"></div>
    ${decks.length === 0 ? `<div class="empty muted">No decks yet.</div>` : ''}
    ${decks
      .map((d) => {
        const c = counts[d.id] || { due: 0, fresh: 0, total: 0 };
        return h`<div class="panel row">
          <div class="grow"><b>${esc(d.name)}</b><div class="muted small">${c.total} cards · ${c.due} due · ${c.fresh} new</div></div>
          <label class="toggle" title="Use in gate"><input type="checkbox" data-deck="${esc(d.id)}" ${d.enabled ? 'checked' : ''}><i></i></label>
          <button class="ghost" data-del="${esc(d.id)}" aria-label="Delete">✕</button>
        </div>`;
      })
      .join('')}
  `;
  view.querySelector('#file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const status = view.querySelector('#importStatus');
    const setStatus = (msg) => (status.innerHTML = `<div class="panel row"><span class="spinner"></span><span class="grow">${esc(msg)}</span></div>`);
    try {
      setStatus('Loading…');
      const [SQL, buf] = await Promise.all([getSQL(), file.arrayBuffer()]);
      const res = await importApkg(new Uint8Array(buf), file.name, SQL, setStatus);
      await requestPersistence();
      status.innerHTML = `<div class="result good">Imported “${esc(res.deck.name)}”: ${res.cardCount} cards, ${res.mediaCount} media files${res.kept ? `, progress kept on ${res.kept}` : ''}.</div>`;
      setTimeout(() => pageDecks(null, view), 1800);
    } catch (err) {
      console.error(err);
      status.innerHTML = `<div class="result bad">Import failed: ${esc(err?.message || err || 'unknown error')}</div>`;
    }
  });
  view.querySelectorAll('[data-deck]').forEach((cb) =>
    cb.addEventListener('change', async () => {
      const d = await get('decks', cb.dataset.deck);
      d.enabled = cb.checked;
      await put('decks', d);
    }),
  );
  view.querySelectorAll('[data-del]').forEach((b) =>
    b.addEventListener('click', async () => {
      const d = await get('decks', b.dataset.del);
      if (!confirm(`Delete “${d.name}” and its progress?`)) return;
      await deleteDeck(d.id);
      pageDecks(null, view);
    }),
  );
}

async function pageStarred(_params, view) {
  const cards = await getAllByIndex('cards', 'starred', 1);
  view.innerHTML = `<h1>Starred</h1><p class="muted small">Cards you starred while answering. Add notes to remember why.</p><div id="list"></div>`;
  const list = view.querySelector('#list');
  if (!cards.length) {
    list.innerHTML = `<div class="empty muted">Tap ★ after answering a card to save it here.</div>`;
    return;
  }
  for (const c of cards) {
    const panel = document.createElement('div');
    panel.className = 'panel';
    panel.appendChild(await cardFrame(c.a, c));
    panel.insertAdjacentHTML('beforeend', `<textarea placeholder="Your note" style="margin-top:10px">${esc(c.note || '')}</textarea><div class="row" style="margin-top:8px"><span class="grow muted small">${esc(c.subdeck || '')}</span><button class="ghost" data-unstar>Unstar</button></div>`);
    panel.querySelector('textarea').addEventListener('change', async (e) => {
      const cur = await get('cards', c.id);
      cur.note = e.target.value;
      await put('cards', cur);
      toast('Note saved');
    });
    panel.querySelector('[data-unstar]').addEventListener('click', async () => {
      const cur = await get('cards', c.id);
      cur.starred = 0;
      await put('cards', cur);
      panel.remove();
    });
    list.appendChild(panel);
  }
}

async function pageSettings(_params, view) {
  const s = await settings();
  const opt = (v, cur, label) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${label}</option>`;
  view.innerHTML = h`
    <h1>Settings</h1>
    <div class="panel">
      <label class="field"><span>Unlock length</span><select data-k="unlockMinutes" data-num>${[1, 2, 3, 5, 10, 15, 20, 30].map((m) => opt(m, s.unlockMinutes, `${m} minute${m > 1 ? 's' : ''}`)).join('')}</select></label>
      <label class="field"><span>Correct answers needed to unlock</span><select data-k="requiredCorrect" data-num>${[1, 2, 3, 5].map((m) => opt(m, s.requiredCorrect, m)).join('')}</select></label>
      <label class="field"><span>Question style</span><select data-k="answerMode">
        ${opt('auto', s.answerMode, 'Auto: multiple choice when possible')}
        ${opt('typed', s.answerMode, 'Type the answer (hardest to cheat)')}
        ${opt('flip', s.answerMode, 'Flip and grade yourself, like Anki')}
      </select></label>
      <label class="field"><span>New cards per day</span><input type="number" min="0" max="500" data-k="newPerDay" data-num value="${s.newPerDay}"></label>
      <label class="field"><span>Target recall (FSRS desired retention)</span><select data-k="retention" data-num>${[0.8, 0.85, 0.9, 0.95].map((r) => opt(r, s.retention, `${Math.round(r * 100)}%`)).join('')}</select></label>
      ${NATIVE ? '' : `<label class="field"><span>Unlock shortcut name</span><input type="text" data-k="unlockShortcut" value="${esc(s.unlockShortcut)}"></label>`}
    </div>
    <h2>Backup</h2>
    <div class="panel">
      <p class="muted small">Safari keeps your data on this phone only. Export a backup now and then. To restore, import your .apkg decks again, then the backup.</p>
      <div class="row" style="margin-top:10px"><button class="grow" id="export">Export backup</button><label class="btn grow">Restore<input type="file" id="restore" accept=".json,application/json" hidden></label></div>
    </div>
    <p style="text-align:center"><a href="#/setup">${NATIVE ? 'App lock settings' : 'Blocking setup guide'}</a></p>
  `;
  view.querySelectorAll('[data-k]').forEach((el) =>
    el.addEventListener('change', async () => {
      let v = el.value;
      if ('num' in el.dataset) v = Number(v);
      await kvSet(el.dataset.k, v);
      if (el.dataset.k === 'unlockMinutes') native({ type: 'setUnlockMinutes', minutes: v });
      toast('Saved');
    }),
  );
  view.querySelector('#export').addEventListener('click', async () => {
    const cards = (await getAll('cards')).map((c) => ({ id: c.id, srs: c.srs, due: c.due, starred: c.starred, note: c.note }));
    const data = { app: 'study-gate', version: 1, exportedAt: new Date().toISOString(), decks: await getAll('decks'), cards, reviews: await getAll('reviews'), unlockLog: await kvGet('unlockLog', []) };
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `study-gate-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  });
  view.querySelector('#restore').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data.app !== 'study-gate') throw new Error('Not a Study Gate backup');
      let n = 0;
      const updated = [];
      for (const b of data.cards) {
        const c = await get('cards', b.id);
        if (!c) continue;
        updated.push({ ...c, srs: b.srs, due: b.due, starred: b.starred, note: b.note });
        n++;
      }
      await putMany('cards', updated);
      await putMany('reviews', data.reviews.map(({ id, ...r }) => r));
      await kvSet('unlockLog', data.unlockLog || []);
      toast(`Restored progress on ${n} cards`);
    } catch (err) {
      toast(`Restore failed: ${err.message}`);
    }
  });
}

async function pageSetup(_params, view) {
  if (NATIVE) return pageLock(null, view);
  const s = await settings();
  const base = `${location.origin}${location.pathname}`;
  const gateUrl = `${base}#/gate?app=`;
  const copy = (text) => `<div class="copy"><code>${esc(text)}</code><button data-copy="${esc(text)}">Copy</button></div>`;
  view.innerHTML = h`
    <h1>Blocking setup</h1>
    <p class="muted">iPhone Shortcuts sends you here whenever you open a distracting app. After you answer, the app opens freely for ${s.unlockMinutes} minutes. Takes about 5 minutes once.</p>

    <h2>1. “Study Unlock” shortcut</h2>
    <div class="panel"><ol class="steps">
      <li>Open <b>Shortcuts</b>, tap <b>+</b>, name it <b>${esc(s.unlockShortcut)}</b>.</li>
      <li>Add <b>Split Text</b>. Set the text to <b>Shortcut Input</b>, split by <b>New Lines</b>. (If Shortcut Input isn't offered, open the shortcut's ⓘ details and turn on <b>Show in Share Sheet</b>, then pick it.)</li>
      <li>Add <b>Get Item from List</b>: <b>First Item</b> from <b>Split Text</b>.</li>
      <li>Add <b>Adjust Date</b>: <b>Add</b> <i>Item from List</i> <b>minutes</b> to <b>Current Date</b>.</li>
      <li>Add <b>Format Date</b>: <b>Adjusted Date</b>, format <b>ISO 8601</b>, include time.</li>
      <li>Add <b>Save File</b>: save <b>Formatted Date</b>. Turn off <b>Ask Where to Save</b>. Folder: <b>Shortcuts</b>. Subpath: ${copy('gate/unlock-until.txt')} Turn on <b>Overwrite If File Exists</b>.</li>
      <li>Add <b>Get Item from List</b>: <b>Last Item</b> from <b>Split Text</b>.</li>
      <li>Add <b>If</b>: <i>Item from List</i> <b>has any value</b>. Inside it add <b>Open URLs</b> with <i>Item from List</i>. Leave Otherwise empty.</li>
    </ol>
    <a class="btn block" href="${esc(`shortcuts://run-shortcut?name=${encodeURIComponent(s.unlockShortcut)}&input=text&text=${encodeURIComponent(`0\n${base}#/setup`)}`)}">Test it (should bounce back here)</a>
    </div>

    <h2>2. “Study Gate” shortcut</h2>
    <div class="panel"><ol class="steps">
      <li>New shortcut named <b>Study Gate</b>.</li>
      <li>Add <b>Get File from Folder</b>: folder <b>Shortcuts</b>, path ${copy('gate/unlock-until.txt')} Turn off <b>Error If Not Found</b>.</li>
      <li>Add <b>Get Dates from Input</b> with that <b>File</b>.</li>
      <li>Add <b>If</b>: <b>Dates</b> <b>is after</b> <b>Current Date</b>. Leave that branch empty (you're still unlocked).</li>
      <li>In <b>Otherwise</b>, add <b>Text</b> with ${copy(gateUrl)} then tap after it and insert the <b>Shortcut Input</b> variable.</li>
      <li>Below the Text (still in Otherwise), add <b>Open URLs</b> with <b>Text</b>.</li>
    </ol></div>

    <h2>3. One automation per app</h2>
    <div class="panel"><ol class="steps">
      <li>In Shortcuts, go to <b>Automation</b> › <b>+</b> › <b>App</b>.</li>
      <li>Choose one app, e.g. Instagram. Tick <b>Is Opened</b>, choose <b>Run Immediately</b>, turn off <b>Notify When Run</b>. Tap Next › New Blank Automation.</li>
      <li>Add <b>Text</b> with the app's name in lowercase, e.g. <code>instagram</code>.</li>
      <li>Add <b>Run Shortcut</b> › <b>Study Gate</b>, and set its input to that <b>Text</b>.</li>
      <li>Repeat for each app. Names that reopen the app automatically: ${Object.keys(APP_SCHEMES).map((k) => `<code>${k}</code>`).join(' ')}.</li>
    </ol></div>

    <h2>4. Make it stick</h2>
    <div class="panel small"><ul>
      <li>Open this page in <b>Safari</b> (not a private tab). The gate opens here, and your decks live in Safari's storage.</li>
      <li>Import a deck on the Decks tab.</li>
      <li>Optional: <b>Share › Add to Home Screen</b> for quick study sessions. The gate itself always opens in Safari.</li>
    </ul></div>
    <button class="primary block" id="done">I've set it up</button>
  `;
  view.querySelectorAll('[data-copy]').forEach((b) =>
    b.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(b.dataset.copy);
        toast('Copied');
      } catch {
        toast('Copy failed. Long-press to copy.');
      }
    }),
  );
  view.querySelector('#done').addEventListener('click', async () => {
    await kvSet('setupDone', true);
    location.hash = '#/';
  });
}

// ---- router -------------------------------------------------------------------

async function pageLock(_params, view) {
  native({ type: 'openLockSettings' });
  history.replaceState(null, '', '#/');
  return pageHome(null, view);
}

const ROUTES = { lock: pageLock, '': pageHome, study: pageStudy, gate: pageGate, decks: pageDecks, starred: pageStarred, settings: pageSettings, setup: pageSetup };

async function route() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, query] = raw.split('?');
  const name = path.split('/')[0];
  const page = ROUTES[name] || pageHome;
  document.body.classList.remove('gate-mode');
  document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('active', a.dataset.tab === (name || 'home')));
  window.scrollTo(0, 0);
  // Each visit renders into its own container, so a slow page that finishes late
  // can't overwrite the page you've since moved to.
  const view = document.createElement('div');
  root.replaceChildren(view);
  try {
    await page(new URLSearchParams(query || ''), view);
  } catch (err) {
    console.error(err);
    view.innerHTML = `<div class="result bad">Something went wrong: ${esc(err?.message || err)}</div>`;
  }
}

window.addEventListener('hashchange', route);
openDb().then(route);

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
