'use strict';
/**
 * NƏRDAX – offline süni intellekt (Uzun nərd).
 * Səviyyələr: 'easy' (təsadüfi), 'medium' (səhvli), 'hard' (ən yaxşı qiymətləndirmə).
 * Bütün gediş ardıcıllıqları (hər iki zərin hər sırası) qiymətləndirilir,
 * ona görə də AI yalnız qanuni gedişlər seçir.
 */
const E = require('./engine');

const N = 24;

// Ardıcıl dolu nöqtə seriyalarının uzunluqlarını qaytarır.
function runs(arr) {
  const out = [];
  let k = 0;
  for (let i = 0; i < N; i++) {
    if (arr[i] > 0) k++;
    else { if (k) out.push(k); k = 0; }
  }
  if (k) out.push(k);
  return out;
}

function runScore(arr) {
  let s = 0;
  for (const k of runs(arr)) {
    if (k >= 2) s += Math.min(k, 5) ** 1.6; // 6-lıq qadağandır, 2-5 faydalıdır
  }
  return s;
}

function pips(arr) {
  let t = 0;
  for (let i = 0; i < N; i++) t += arr[i] * (N - i);
  return t;
}

// p oyunçusu üçün mövqe qiyməti (böyük = yaxşı)
function evaluate(s, p) {
  const o = E.other(p);
  if (s.winner === p) return 1e6;
  if (s.winner === o) return -1e6;
  const mine = s.pos[p];
  const theirs = s.pos[o];
  let score = (pips(theirs) - pips(mine)) * 1.0 + (s.off[p] - s.off[o]) * 8;

  // Öz blokları yaxşıdır, rəqibin blokları pisdir
  score += runScore(mine) * 3;
  score -= runScore(theirs) * 2.5;

  // Rəqibin qarşısını kəsmək: rəqib daşlarının dərhal önündə bağlı nöqtələr
  let blockedAhead = 0;
  for (let q = 0; q < N; q++) {
    if (!theirs[q]) continue;
    for (let d = 1; d <= 6; d++) {
      const t = q + d;
      if (t >= N) break;
      if (mine[(t + 12) % 24] > 0) blockedAhead++;
    }
  }
  score += blockedAhead * 0.7;

  // Baş: daşları başdan vaxtında çıxarmaq lazımdır
  score -= mine[0] * 0.6;

  // Evə çatmış daşlar
  let home = 0;
  for (let i = E.HOME_START; i < N; i++) home += mine[i];
  score += home * 0.4;

  // Tək qalmış daşlar (boşluqlar) kiçik cərimə
  let lone = 0;
  for (let i = 1; i < N - 1; i++) if (mine[i] === 1 && !mine[i - 1] && !mine[i + 1]) lone++;
  score -= lone * 0.8;

  return score;
}

function applySeq(s, seq) {
  const n = E.clone(s);
  for (const m of seq) E.applyStep(n, m);
  return n;
}

/** Cari gediş üçün tam ardıcıllıq seçir. [] qaytararsa gediş yoxdur. */
function chooseTurn(s, level = 'hard', rng = Math.random) {
  const { sequences } = E.maximalSequences(s);
  if (!sequences.length || !sequences[0].length) return [];
  if (level === 'easy') return sequences[Math.floor(rng() * sequences.length)];
  const p = s.turn;
  let best = null;
  let bestScore = -Infinity;
  for (const seq of sequences) {
    let v = evaluate(applySeq(s, seq), p);
    if (level === 'medium') v += (rng() - 0.5) * 30; // səhv etmə ehtimalı
    if (v > bestScore) { bestScore = v; best = seq; }
  }
  return best;
}

/** Seçilmiş ardıcıllığı mühərrikdə addım-addım oynayır. */
function playTurn(s, level = 'hard', rng = Math.random) {
  const seq = chooseTurn(s, level, rng);
  const p = s.turn;
  let n = s;
  for (const m of seq) {
    if (n.phase !== 'move' || n.turn !== p) break;
    n = E.play(n, m);
  }
  return n;
}

module.exports = { chooseTurn, playTurn, evaluate };
