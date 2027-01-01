// What a reply may show in place. Wide, every kind of object. Narrow, only
// what costs no query: a run's state and a dashboard's picture.
const MAX_LIVE_CARDS = 6;
const WIDE_CARDS = new Set(['chart', 'table', 'insight', 'model', 'dashboard', 'run']);
const NARROW_CARDS = new Set(['dashboard', 'run']);

export const embedPolicy = narrow => {
  const kinds = narrow ? NARROW_CARDS : WIDE_CARDS;
  return { embed: ref => kinds.has(ref.type), maxLive: MAX_LIVE_CARDS, exclude: [] };
};
