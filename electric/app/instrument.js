'use strict';
/* Which instrument a tuning belongs to, and the tunings on offer. Tunings are MIDI pitches, string 1 (the thinnest) first. */
const Inst = (() => {
  const TUNINGS = {
    guitar: {
      Standard: [64, 59, 55, 50, 45, 40], 'Half step down': [63, 58, 54, 49, 44, 39], 'Whole step down': [62, 57, 53, 48, 43, 38], 'Drop D': [64, 59, 55, 50, 45, 38], 'Drop C': [62, 57, 53, 48, 43, 36], 'Open G': [62, 59, 55, 50, 43, 38], DADGAD: [62, 57, 55, 50, 45, 38],
      '7 strings': [64, 59, 55, 50, 45, 40, 35], '7 strings, drop A': [64, 59, 55, 50, 45, 40, 33], '8 strings': [64, 59, 55, 50, 45, 40, 35, 30],
    },
    bass: {
      'Bass, 4 strings': [43, 38, 33, 28], 'Bass, half step down': [42, 37, 32, 27], 'Bass, drop D': [43, 38, 33, 26], 'Bass, tuned B E A D': [38, 33, 28, 23], 'Bass, 5 strings': [43, 38, 33, 28, 23], 'Bass, 6 strings': [48, 43, 38, 33, 28, 23],
    },
  };
  const bass = t => !!t && t[0] <= 52, family = t => bass(t) ? 'bass' : 'guitar';
  /** The same instrument with one low string more, or back to its usual number. */
  const extra = t => { const b = bass(t), n = b ? 4 : 6; return t.length > n ? t.slice(0, n) : [...t, t[t.length - 1] - 5]; };
  return { TUNINGS, ALL: { ...TUNINGS.guitar, ...TUNINGS.bass }, bass, family, extra, usual: t => bass(t) ? 4 : 6, scale: t => bass(t) ? 86.4 : 64.8, frets: t => bass(t) ? 24 : 22,
    word: t => bass(t) ? 'Bass' : 'Guitar' };
})();
if (typeof module !== 'undefined') module.exports = Inst;
