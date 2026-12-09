"use strict";
// Spaced repetition for flashcards: FSRS-5 (the Free Spaced Repetition Scheduler, as used by Anki), with its default
// parameters. Pure functions with no page state, so tests/test_flashcards.py can check them in Node.
// A card's saved state: {s: stability in days, d: difficulty 1-10, due: "YYYY-MM-DD", last: "YYYY-MM-DD",
// reps, lapses}. Cards saved by older Whetnotes (ease, ivl) are carried over the first time they're reviewed.

const FSRS = (() => {
  const W = [0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192, 1.01925,
             1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621];
  const DECAY = -0.5, FACTOR = 19 / 81;          // so that recall is 90% after S days
  const MAX_IVL = 36500;
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const day = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5;
  const iso = n => new Date(n * 864e5).toISOString().slice(0, 10);

  const retrievability = (t, s) => Math.pow(1 + FACTOR * t / s, DECAY);
  const initS = g => W[g - 1];
  const initD = g => clamp(W[4] - Math.exp(W[5] * (g - 1)) + 1, 1, 10);
  const interval = (s, retention) => clamp(Math.round(s / FACTOR * (Math.pow(retention, 1 / DECAY) - 1)), 1, MAX_IVL);
  function nextD(d, g){
    const delta = -W[6] * (g - 3);
    const damped = d + delta * (10 - d) / 9;
    return clamp(W[7] * initD(4) + (1 - W[7]) * damped, 1, 10);
  }
  function recallS(d, s, r, g){
    const hard = g === 2 ? W[15] : 1, easy = g === 4 ? W[16] : 1;
    return s * (1 + Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp((1 - r) * W[10]) - 1) * hard * easy);
  }
  function forgetS(d, s, r){
    return Math.min(s, W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp((1 - r) * W[14]));
  }
  const shortTermS = (s, g) => s * Math.exp(W[17] * (g - 3 + W[18]));

  /* Older Whetnotes used SM-2 (ease and interval): start FSRS from where that left the card. */
  function fromOld(c){
    if (c.s) return c;
    if (c.ivl === undefined && c.ease === undefined) return null;
    return {...c, s: Math.max(0.5, c.ivl || 0.5), d: clamp(5 + (2.5 - (c.ease || 2.5)) * (4 / 1.2), 1, 10)};
  }

  /* Review a card. grade: 0 Again, 1 Hard, 2 Good, 3 Easy. Returns the new state; .ivl is the days until it's due
     (0 = again today). today: "YYYY-MM-DD". retention: how likely you should be to remember it when it's due. */
  function review(card, grade, today, retention = 0.9){
    const g = grade + 1, prev = card ? fromOld(card) : null;
    const out = {reps: (card?.reps || 0) + 1, lapses: (card?.lapses || 0) + (g === 1 ? 1 : 0), last: today};
    if (!prev){
      out.s = initS(g); out.d = initD(g);
    } else {
      const t = prev.last ? Math.max(0, day(today) - day(prev.last)) : 0;
      if (t < 1){
        out.s = shortTermS(prev.s, g);
      } else {
        const r = retrievability(t, prev.s);
        out.s = g === 1 ? forgetS(prev.d, prev.s, r) : recallS(prev.d, prev.s, r, g);
      }
      out.d = nextD(prev.d, g);
    }
    out.s = clamp(out.s, 0.01, MAX_IVL);
    out.ivl = g === 1 ? 0 : interval(out.s, retention);
    out.due = iso(day(today) + out.ivl);
    return out;
  }
  return {review, retrievability, interval, W};
})();
if (typeof module !== "undefined") module.exports = FSRS;   // for the tests
