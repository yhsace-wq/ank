// Reads Anki .apkg / .colpkg files in the browser.
// Supports all three package formats:
//   v1  collection.anki2   (schema 11, very old Anki)
//   v2  collection.anki21  (schema 11, "legacy" export in modern Anki)
//   v3  collection.anki21b (zstd-compressed, schema 18, default since Anki 2.1.50)
import { unzipSync } from '../vendor/fflate.js';
import { decompress as zstdDecompress } from '../vendor/fzstd.js';
import { readFields, getString, getVarint, getAll } from './protobuf.js';

const utf8 = new TextDecoder();

function isZstd(bytes) {
  return bytes.length >= 4 && bytes[0] === 0x28 && bytes[1] === 0xb5 && bytes[2] === 0x2f && bytes[3] === 0xfd;
}

function unzipOnly(bytes, names) {
  const wanted = new Set(names);
  return unzipSync(bytes, { filter: (f) => wanted.has(f.name) });
}

function listZipNames(bytes) {
  const names = [];
  unzipSync(bytes, {
    filter: (f) => {
      names.push(f.name);
      return false;
    },
  });
  return names;
}

function queryAll(db, sql, params) {
  const stmt = db.prepare(sql);
  if (params) stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

function tableExists(db, name) {
  return queryAll(db, "SELECT name FROM sqlite_master WHERE type='table' AND name=?", [name]).length > 0;
}

function readNotetypesV11(db) {
  const row = queryAll(db, 'SELECT models, decks FROM col LIMIT 1')[0];
  const models = JSON.parse(row.models || '{}');
  const decks = JSON.parse(row.decks || '{}');
  const notetypes = new Map();
  for (const m of Object.values(models)) {
    notetypes.set(Number(m.id), {
      id: Number(m.id),
      name: m.name,
      isCloze: m.type === 1,
      css: m.css || '',
      fields: [...m.flds].sort((a, b) => a.ord - b.ord).map((f) => f.name),
      templates: [...m.tmpls]
        .sort((a, b) => a.ord - b.ord)
        .map((t) => ({ ord: t.ord, name: t.name, qfmt: t.qfmt || '', afmt: t.afmt || '' })),
    });
  }
  const deckNames = new Map();
  for (const d of Object.values(decks)) deckNames.set(Number(d.id), d.name);
  return { notetypes, deckNames };
}

function readNotetypesV18(db) {
  const notetypes = new Map();
  for (const nt of queryAll(db, 'SELECT id, name, config FROM notetypes')) {
    const cfg = readFields(nt.config || new Uint8Array());
    notetypes.set(Number(nt.id), {
      id: Number(nt.id),
      name: nt.name,
      isCloze: getVarint(cfg, 1) === 1,
      css: getString(cfg, 3),
      fields: [],
      templates: [],
    });
  }
  for (const f of queryAll(db, 'SELECT ntid, ord, name FROM fields ORDER BY ntid, ord')) {
    notetypes.get(Number(f.ntid))?.fields.push(f.name);
  }
  for (const t of queryAll(db, 'SELECT ntid, ord, name, config FROM templates ORDER BY ntid, ord')) {
    const cfg = readFields(t.config || new Uint8Array());
    notetypes.get(Number(t.ntid))?.templates.push({
      ord: t.ord,
      name: t.name,
      qfmt: getString(cfg, 1),
      afmt: getString(cfg, 2),
    });
  }
  const deckNames = new Map();
  for (const d of queryAll(db, 'SELECT id, name FROM decks')) {
    // Schema 18 separates deck levels with \x1f instead of "::".
    deckNames.set(Number(d.id), String(d.name).split('\x1f').join('::'));
  }
  return { notetypes, deckNames };
}

// Modern collections declare columns with Anki's custom "unicase" collation, which
// sql.js doesn't have, so queries on those tables fail. Strip it from the schema.
function openWithoutUnicase(SQL, bytes) {
  let db = new SQL.Database(bytes);
  const n = queryAll(db, "SELECT count(*) AS n FROM sqlite_master WHERE sql LIKE '%unicase%'")[0].n;
  if (!n) return db;
  db.run('PRAGMA writable_schema=ON');
  db.run("UPDATE sqlite_master SET sql = replace(sql, 'COLLATE unicase', '') WHERE sql LIKE '%unicase%'");
  db.run('PRAGMA writable_schema=OFF');
  const fixed = db.export();
  db.close();
  return new SQL.Database(fixed);
}

function parseCardData(data) {
  if (!data || typeof data !== 'string' || data[0] !== '{') return null;
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

/**
 * Parse an Anki package.
 * @param {Uint8Array} bytes  The .apkg file contents.
 * @param {object} SQL        An initialised sql.js module.
 * @returns {object} { version, crt, notetypes, deckNames, notes, cards, media, extractMedia }
 */
export function parseApkg(bytes, SQL) {
  const names = listZipNames(bytes);
  if (names.length === 0) throw new Error('This file is not a valid Anki package (empty zip).');

  let version = 0;
  if (names.includes('meta')) {
    const meta = unzipOnly(bytes, ['meta']).meta;
    version = getVarint(readFields(meta), 1);
  }
  if (!version) {
    if (names.includes('collection.anki21b')) version = 3;
    else if (names.includes('collection.anki21')) version = 2;
    else if (names.includes('collection.anki2')) version = 1;
  }
  const colName = { 1: 'collection.anki2', 2: 'collection.anki21', 3: 'collection.anki21b' }[version];
  if (!colName || !names.includes(colName)) {
    throw new Error('Could not find an Anki collection inside this file.');
  }

  const extracted = unzipOnly(bytes, [colName, 'media']);
  let colBytes = extracted[colName];
  if (isZstd(colBytes)) colBytes = zstdDecompress(colBytes);

  const db = openWithoutUnicase(SQL, colBytes);
  try {
    const isV18 = tableExists(db, 'notetypes');
    const { notetypes, deckNames } = isV18 ? readNotetypesV18(db) : readNotetypesV11(db);
    const crt = Number(queryAll(db, 'SELECT crt FROM col LIMIT 1')[0]?.crt || 0);

    const notes = new Map();
    for (const n of queryAll(db, 'SELECT id, mid, flds, tags FROM notes')) {
      notes.set(Number(n.id), {
        id: Number(n.id),
        mid: Number(n.mid),
        fields: String(n.flds).split('\x1f'),
        tags: String(n.tags || '').trim().split(/\s+/).filter(Boolean),
      });
    }

    const hasData = queryAll(db, 'PRAGMA table_info(cards)').some((c) => c.name === 'data');
    const cards = queryAll(
      db,
      `SELECT id, nid, did, ord, type, queue, due, ivl, factor, reps, lapses${hasData ? ', data' : ''} FROM cards ORDER BY nid, ord`,
    ).map((c) => ({
      id: Number(c.id),
      nid: Number(c.nid),
      did: Number(c.did),
      ord: Number(c.ord),
      type: Number(c.type),
      queue: Number(c.queue),
      due: Number(c.due),
      ivl: Number(c.ivl),
      factor: Number(c.factor),
      reps: Number(c.reps),
      lapses: Number(c.lapses),
      memory: parseCardData(c.data),
    }));

    // Media map: index-in-zip -> real filename.
    let media = [];
    const mediaRaw = extracted.media;
    if (mediaRaw && mediaRaw.length) {
      const zstdMedia = version === 3;
      if (zstdMedia) {
        const decoded = isZstd(mediaRaw) ? zstdDecompress(mediaRaw) : mediaRaw;
        media = getAll(readFields(decoded), 1).map((entry, i) => ({ zipName: String(i), name: getString(readFields(entry), 1) }));
      } else {
        const map = JSON.parse(utf8.decode(mediaRaw) || '{}');
        media = Object.entries(map).map(([zipName, name]) => ({ zipName, name }));
      }
      media = media.filter((m) => m.name && names.includes(m.zipName));
    }

    // Pull media out of the zip in batches so big decks don't need every file in memory at once.
    const extractMedia = (entries) => {
      const files = unzipOnly(bytes, entries.map((e) => e.zipName));
      return entries.map((e) => {
        let data = files[e.zipName];
        if (data && isZstd(data)) data = zstdDecompress(data);
        return { name: e.name, data };
      });
    };

    return { version, crt, notetypes, deckNames, notes, cards, media, extractMedia };
  } finally {
    db.close();
  }
}
