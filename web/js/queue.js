// Cards are indexed by `due`. New cards sort after every real due date, in Anki's new-card order.
export const NEW_BASE = 8e15;
export function queueKey(srs, newPos = 0) {
  return srs.state === 0 ? NEW_BASE + newPos : srs.due;
}
