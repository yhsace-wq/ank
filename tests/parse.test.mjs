import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { parseApkg } from '../web/js/apkg.js';
import { buildRecords } from '../web/js/importer.js';
const require = createRequire(import.meta.url);
const initSqlJs = require('../web/vendor/sql-wasm.js');
const SQL = await initSqlJs({ locateFile: (f) => new URL('../web/vendor/' + f, import.meta.url).pathname });
const files = process.argv.slice(2);
for (const f of files) {
  const parsed = parseApkg(new Uint8Array(readFileSync(f)), SQL);
  const { deck, cards, skipped, notetypes } = buildRecords(parsed, f.split('/').pop());
  console.log(`\n== ${f}: format v${parsed.version}, deck "${deck.name}", ${cards.length} cards, ${skipped} skipped, ${parsed.media.length} media, ${notetypes.length} notetypes`);
  for (const c of cards) console.log(JSON.stringify({ q: c.q.replace(/<style[\s\S]*?<\/style>/g,'').slice(0, 90), key: c.answerKey, type: c.typeAnswer, sub: c.subdeck, state: c.srs.state, group: c.groupKey.split(':').slice(2).join(':') }));
  const media = parsed.extractMedia(parsed.media);
  console.log('media:', media.map((m) => [m.name, m.data?.length, m.data && Buffer.from(m.data.slice(1, 4)).toString()]));
  assert.equal(media[0].name, 'heart.png');
  assert.equal(Buffer.from(media[0].data.slice(1, 4)).toString(), 'PNG');
  assert.equal(cards.length, 13);
  const cl = cards.filter((c) => c.groupKey.endsWith(':c'));
  assert.deepEqual(cl.map((c) => c.answerKey).sort(), ['K', 'Warfarin']);
  assert.ok(cl.some((c) => c.q.includes('[letter]')));
  assert.equal(cards.find((c) => c.typeAnswer)?.answerKey, 'Protamine sulfate');
  assert.ok(cards.some((c) => c.subdeck === 'Pharm::Cardio'));
  assert.ok(cards.some((c) => c.srs.state === 2 && c.srs.scheduled_days >= 5 && c.due > Date.now()), 'review progress imported');
}
console.log('\nALL PARSE TESTS PASSED');
