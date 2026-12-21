// FSRS scheduling (the algorithm modern Anki uses), via ts-fsrs.
import { fsrs, generatorParameters, Rating, State } from '../vendor/ts-fsrs.js';
import { queueKey } from './queue.js';

export { Rating, State };

let scheduler = null;
let currentRetention = null;

function getScheduler(retention = 0.9) {
  if (!scheduler || currentRetention !== retention) {
    scheduler = fsrs(generatorParameters({ enable_fuzz: true, enable_short_term: true, request_retention: retention }));
    currentRetention = retention;
  }
  return scheduler;
}

function toFsrsCard(srs) {
  return {
    due: new Date(srs.due),
    stability: srs.stability,
    difficulty: srs.difficulty,
    elapsed_days: srs.elapsed_days,
    scheduled_days: srs.scheduled_days,
    learning_steps: srs.learning_steps ?? 0,
    reps: srs.reps,
    lapses: srs.lapses,
    state: srs.state,
    last_review: srs.last_review ? new Date(srs.last_review) : undefined,
  };
}

function fromFsrsCard(c) {
  return {
    due: c.due.getTime(),
    stability: c.stability,
    difficulty: c.difficulty,
    elapsed_days: c.elapsed_days,
    scheduled_days: c.scheduled_days,
    learning_steps: c.learning_steps ?? 0,
    reps: c.reps,
    lapses: c.lapses,
    state: c.state,
    last_review: c.last_review ? c.last_review.getTime() : null,
  };
}

/** Returns a new card record with updated scheduling. */
export function grade(card, rating, now = Date.now(), retention = 0.9) {
  const { card: next } = getScheduler(retention).next(toFsrsCard(card.srs), new Date(now), rating);
  const srs = fromFsrsCard(next);
  return { ...card, srs, due: queueKey(srs) };
}

/** Human-readable next interval for each rating, for the self-grade buttons. */
export function previewIntervals(card, now = Date.now(), retention = 0.9) {
  const out = {};
  const preview = getScheduler(retention).repeat(toFsrsCard(card.srs), new Date(now));
  for (const r of [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy]) {
    out[r] = formatInterval(preview[r].card.due.getTime() - now);
  }
  return out;
}

export function formatInterval(ms) {
  const m = ms / 60000;
  if (m < 1) return '<1m';
  if (m < 60) return `${Math.round(m)}m`;
  const h = m / 60;
  if (h < 24) return `${Math.round(h)}h`;
  const d = h / 24;
  if (d < 30) return `${Math.round(d)}d`;
  if (d < 365) return `${(d / 30).toFixed(1).replace(/\.0$/, '')}mo`;
  return `${(d / 365).toFixed(1).replace(/\.0$/, '')}y`;
}
