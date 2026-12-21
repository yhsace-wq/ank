import assert from 'node:assert/strict';
import { checkTyped, pickDistractors, mentalMathQuestion } from '../web/js/quiz.js';
import { grade, previewIntervals, Rating } from '../web/js/sched.js';
import { srsFromAnki } from '../web/js/importer.js';
import { renderCard } from '../web/js/render.js';

assert.equal(checkTyped('protamine sulfate', 'Protamine sulfate'), 'exact');
assert.equal(checkTyped('protamine sulphate', 'Protamine sulfate'), 'close');
assert.equal(checkTyped('heparin', 'Protamine sulfate'), 'wrong');
assert.equal(checkTyped('', 'K'), 'wrong');
assert.equal(checkTyped('k', 'K'), 'exact');
assert.equal(checkTyped('j', 'K'), 'wrong', 'one-letter answers need exact match');
assert.equal(checkTyped('ACE inhibitor', 'an ACE inhibitor'), 'exact');
assert.equal(checkTyped('Paris', 'Paris, France'), 'exact');

const d = pickDistractors('Loop diuretic', ['loop diuretic', 'ACE inhibitor', 'Beta blocker', 'Loop diuretic', 'Statin', '42', 'A very long answer that is a sentence about things']);
assert.equal(d.length, 3);
assert.ok(!d.map((x) => x.toLowerCase()).includes('loop diuretic'));
assert.ok(!d.includes('42'), 'prefer same-shape distractors');

for (let i = 0; i < 50; i++) {
  const q = mentalMathQuestion();
  assert.equal(new Set(q.options).size, 4);
  assert.equal(q.options[q.correctIndex], q.card.answerKey);
}

const now = Date.UTC(2026, 11, 21, 12);
const newCard = { id: 'x', srs: srsFromAnki({ type: 0, reps: 0, lapses: 0 }, 0, now) };
const g = grade(newCard, Rating.Good, now);
assert.ok(g.srs.due > now && g.srs.reps === 1, 'graded new card is scheduled');
assert.ok(g.due < 8e15, 'leaves the new queue');
const again = grade(g, Rating.Again, now + 600000);
assert.ok(again.srs.due < g.srs.due + 86400000);
const review = { id: 'r', srs: srsFromAnki({ type: 2, ivl: 10, factor: 2500, due: 100, reps: 5, lapses: 0 }, Math.floor(now / 1000) - 100 * 86400, now) };
const iv = previewIntervals(review, now);
console.log('review card intervals', iv);
const good = grade(review, Rating.Good, now);
assert.ok(good.srs.scheduled_days >= 10, `interval grows (${good.srs.scheduled_days}d)`);

const nt = { name: 'Basic', isCloze: false, fields: ['Front', 'Back', 'Extra'], templates: [] };
const r = renderCard({ notetype: nt, template: { name: 'Card 1', qfmt: '{{Front}}{{#Extra}}<i>{{Extra}}</i>{{/Extra}}{{^Extra}}none{{/Extra}}', afmt: '{{FrontSide}}<hr id=answer>{{Back}}{{hint:Extra}}' }, fieldValues: ['Q', 'A &amp; B', ''], tags: [], deck: 'D', ord: 0 });
assert.equal(r.question, 'Qnone');
assert.ok(r.answer.startsWith('Qnone<hr id=answer>A &amp; B'));
assert.equal(r.answerKey, 'A & B');
const jp = renderCard({ notetype: { ...nt, fields: ['Front', 'Back'] }, template: { name: 'c', qfmt: '{{furigana:Front}}', afmt: '{{kana:Front}}' }, fieldValues: ['漢字[かんじ]', ''], tags: [], deck: 'D', ord: 0 });
assert.equal(jp.question, '<ruby><rb>漢字</rb><rt>かんじ</rt></ruby>');
console.log('ALL LOGIC TESTS PASSED');
