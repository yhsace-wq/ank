// Turns a parsed Anki package into the app's own deck/card records and saves them.
import { parseApkg } from './apkg.js';
import { renderCard } from './render.js';
import { tx, putMany } from './db.js';
import { queueKey } from './queue.js';

const DAY = 86400000;

export function hashId(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return 'd' + (h >>> 0).toString(36);
}

const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm',
};
export function mimeFor(name) {
  return MIME[String(name).split('.').pop().toLowerCase()] || 'application/octet-stream';
}

function clamp(x, lo, hi) {
  return Math.max(lo, Math.min(hi, x));
}

/** Convert an Anki card's scheduling into an FSRS card state (keeps your Anki progress). */
export function srsFromAnki(c, crtSeconds, now = Date.now()) {
  const base = { due: now, stability: 0, difficulty: 0, elapsed_days: 0, scheduled_days: 0, learning_steps: 0, reps: c.reps || 0, lapses: c.lapses || 0, state: 0, last_review: null };
  const mem = c.memory || {};
  if (c.type === 0) return base;
  if (c.type === 2) {
    const ivl = Math.max(c.ivl, 1);
    const due = (crtSeconds + c.due * 86400) * 1000;
    const difficulty = typeof mem.d === 'number' ? clamp(mem.d, 1, 10) : clamp(5 + (2500 - (c.factor || 2500)) / 200, 1, 10);
    return {
      ...base,
      due,
      stability: typeof mem.s === 'number' ? mem.s : ivl,
      difficulty,
      scheduled_days: ivl,
      state: 2,
      last_review: due - ivl * DAY,
    };
  }
  // Learning (1) or relearning (3): due now, short-term state.
  return {
    ...base,
    due: now,
    stability: typeof mem.s === 'number' ? mem.s : 0.5,
    difficulty: typeof mem.d === 'number' ? clamp(mem.d, 1, 10) : 5,
    state: c.type === 3 ? 3 : 1,
    last_review: now - DAY,
  };
}

/** Pure transformation (no storage) so it can be unit-tested. */
export function buildRecords(parsed, fileName, now = Date.now()) {
  const { notetypes, deckNames, notes, cards, crt } = parsed;

  // Name the deck after the most common top-level Anki deck.
  const counts = new Map();
  for (const c of cards) {
    const top = (deckNames.get(c.did) || 'Default').split('::')[0];
    counts.set(top, (counts.get(top) || 0) + 1);
  }
  let deckName = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!deckName || deckName === 'Default') deckName = String(fileName || 'Imported deck').replace(/\.(apkg|colpkg)$/i, '');
  const deckId = hashId(deckName);

  const ntRecords = [];
  for (const nt of notetypes.values()) ntRecords.push({ id: `${deckId}:${nt.id}`, deckId, name: nt.name, css: nt.css, isCloze: nt.isCloze });

  const cardRecords = [];
  let skipped = 0;
  for (const c of cards) {
    const note = notes.get(c.nid);
    const nt = note && notetypes.get(note.mid);
    if (!nt) {
      skipped++;
      continue;
    }
    const template = nt.isCloze ? nt.templates[0] : nt.templates.find((t) => t.ord === c.ord);
    if (!template) {
      skipped++;
      continue;
    }
    const subdeck = deckNames.get(c.did) || deckName;
    const r = renderCard({ notetype: nt, template, fieldValues: note.fields, tags: note.tags, deck: subdeck, ord: c.ord });
    if (r.questionEmpty) {
      skipped++;
      continue;
    }
    const srs = srsFromAnki(c, crt, now);
    cardRecords.push({
      id: `${deckId}:${c.id}`,
      deckId,
      ankiId: c.id,
      nid: c.nid,
      ntKey: `${deckId}:${nt.id}`,
      groupKey: `${deckId}:${nt.id}:${nt.isCloze ? 'c' : c.ord}`,
      q: r.question,
      a: r.answer,
      answerKey: r.answerKey,
      typeAnswer: r.typeAnswer,
      subdeck,
      tags: note.tags,
      newPos: c.type === 0 ? c.due : 0,
      suspended: c.queue === -1,
      starred: 0,
      due: queueKey(srs, c.type === 0 ? c.due : 0),
      srs,
    });
  }
  return { deck: { id: deckId, name: deckName, importedAt: now, enabled: true, fileName }, notetypes: ntRecords, cards: cardRecords, skipped };
}

/**
 * Import a package into IndexedDB. Re-importing a deck keeps your progress on cards
 * that already exist and updates their content.
 */
export async function importApkg(bytes, fileName, SQL, onProgress = () => {}) {
  onProgress('Reading package…');
  const parsed = parseApkg(bytes, SQL);
  onProgress(`Rendering ${parsed.cards.length} cards…`);
  const { deck, notetypes, cards, skipped } = buildRecords(parsed, fileName);
  if (cards.length === 0) throw new Error('No usable cards found in this deck.');

  // Merge with any existing copy of this deck.
  const existing = await tx('cards', 'readonly', (s) => new Promise((resolve) => {
    const map = new Map();
    const r = s.index('deckId').openCursor(IDBKeyRange.only(deck.id));
    r.onsuccess = () => {
      const cur = r.result;
      if (!cur) return resolve(map);
      map.set(cur.value.id, cur.value);
      cur.continue();
    };
  }));
  let kept = 0;
  for (const c of cards) {
    const old = existing.get(c.id);
    if (old) {
      c.srs = old.srs;
      c.due = old.due;
      c.starred = old.starred;
      c.note = old.note;
      kept++;
    }
  }

  for (let i = 0; i < cards.length; i += 2000) {
    await putMany('cards', cards.slice(i, i + 2000));
    onProgress(`Saved ${Math.min(i + 2000, cards.length)} / ${cards.length} cards…`);
  }
  await putMany('notetypes', notetypes);

  const BATCH = 100;
  for (let i = 0; i < parsed.media.length; i += BATCH) {
    const files = parsed.extractMedia(parsed.media.slice(i, i + BATCH));
    await putMany(
      'media',
      // Stored as ArrayBuffer: some WebKit builds can't put Blobs in IndexedDB.
      files.filter((f) => f.data).map((f) => ({ id: `${deck.id}/${f.name}`, deckId: deck.id, type: mimeFor(f.name), data: f.data.slice().buffer })),
    );
    onProgress(`Saved media ${Math.min(i + BATCH, parsed.media.length)} / ${parsed.media.length}…`);
  }

  deck.cardCount = cards.length;
  await putMany('decks', [deck]);
  return { deck, cardCount: cards.length, mediaCount: parsed.media.length, skipped, kept, formatVersion: parsed.version };
}
