'use strict';
/**
 * NƏRDAX – Uzun nərd (long backgammon) rules engine.
 *
 * Koordinatlar: hər oyunçu öz yolunu 0..23 kimi görür.
 *   0      = baş (head), 15 daş burada başlayır
 *   18..23 = ev (home)
 *   24     = taxtadan çıxarmaq (bear off)
 * Rəqibin öz koordinatı q taxtada mənim koordinatım (q+12)%24 nöqtəsinə uyğundur.
 * Vuruş yoxdur: rəqib daşı olan nöqtəyə getmək olmaz.
 *
 * Qaydalar:
 *  - Hər gedişdə başdan yalnız 1 daş götürmək olar. İlk gedişdə 3-3 və 4-4 gələndə 2 daş.
 *  - 6 ardıcıl nöqtə qapamaq olmaz, əgər rəqibin heç olmasa 1 daşı bu blokdan irəlidə deyilsə.
 *  - Mümkündürsə hər iki zər oynanmalıdır; yalnız biri mümkündürsə böyük zər oynanmalıdır.
 *  - Bütün 15 daş evdə olanda çıxarmaq olar.
 *  - Qalib: 15 daşı əvvəl çıxaran. Rəqib heç daş çıxarmayıbsa "mars" = 2 xal.
 * Məlum sadələşdirmə: 6-lıq bloku yoxlayanda 23→0 keçidi (dairəvi qonşuluq) nəzərə alınmır.
 */

const N = 24;
const CHECKERS = 15;
const HOME_START = 18;
const FIRST_TURN_TWO_HEAD = [3, 4];

const other = (p) => (p === 'w' ? 'b' : 'w');
const oppIdx = (i) => (i + 12) % 24;

function newGame() {
  const mk = () => {
    const a = new Array(N).fill(0);
    a[0] = CHECKERS;
    return a;
  };
  return {
    pos: { w: mk(), b: mk() },
    off: { w: 0, b: 0 },
    turn: 'w',
    dice: [],
    remaining: [],
    headMoves: 0,
    headLimit: 1,
    turnCount: { w: 0, b: 0 },
    phase: 'roll', // roll | move | over
    winner: null,
    points: 0,
    passed: false,
  };
}

function clone(s) {
  return {
    ...s,
    pos: { w: s.pos.w.slice(), b: s.pos.b.slice() },
    off: { ...s.off },
    dice: s.dice.slice(),
    remaining: s.remaining.slice(),
    turnCount: { ...s.turnCount },
  };
}

function allHome(s, p) {
  const a = s.pos[p];
  for (let i = 0; i < HOME_START; i++) if (a[i] > 0) return false;
  return true;
}

function hasRun(arr, a) {
  for (let i = a; i < a + 6; i++) if (!(arr[i] > 0)) return false;
  return true;
}

// Yeni yaranan 6-lıq blok qaydaya ziddirmi?
function createsIllegalBlock(s, before, after) {
  const o = other(s.turn);
  for (let a = 0; a + 5 < N; a++) {
    if (hasRun(after, a) && !hasRun(before, a)) {
      let ahead = false;
      for (let q = 0; q < N; q++) {
        if (s.pos[o][q] > 0 && (q + 12) % 24 > a + 5) {
          ahead = true;
          break;
        }
      }
      if (!ahead) return true;
    }
  }
  return false;
}

function stepMoves(s, die) {
  const p = s.turn;
  const o = other(p);
  const mine = s.pos[p];
  const home = allHome(s, p);
  const res = [];
  for (let from = 0; from < N; from++) {
    if (!mine[from]) continue;
    if (from === 0 && s.headMoves >= s.headLimit) continue;
    const to = from + die;
    if (to >= N) {
      if (!home) continue;
      if (to > N) {
        let farther = false;
        for (let i = HOME_START; i < from; i++) if (mine[i] > 0) farther = true;
        if (farther) continue;
      }
      res.push({ from, to: N, die });
      continue;
    }
    if (s.pos[o][oppIdx(to)] > 0) continue;
    const after = mine.slice();
    after[from]--;
    after[to]++;
    if (createsIllegalBlock(s, mine, after)) continue;
    res.push({ from, to, die });
  }
  return res;
}

function applyStep(s, m) {
  const p = s.turn;
  s.pos[p][m.from]--;
  if (m.to === N) s.off[p]++;
  else s.pos[p][m.to]++;
  if (m.from === 0) s.headMoves++;
  s.remaining.splice(s.remaining.indexOf(m.die), 1);
  if (s.off[p] === CHECKERS) {
    s.winner = p;
    s.points = s.off[other(p)] === 0 ? 2 : 1;
    s.phase = 'over';
  }
}

function endTurn(s) {
  s.turnCount[s.turn]++;
  s.turn = other(s.turn);
  s.dice = [];
  s.remaining = [];
  s.headMoves = 0;
  s.headLimit = 1;
  s.phase = 'roll';
}

// Maksimal uzunluqlu gediş ardıcıllıqlarının hamısı (iki zərin hər sırası daxil).
function maximalSequences(s) {
  let best = 0;
  let out = [];
  (function dfs(st, seq) {
    let extended = false;
    if (!st.winner) {
      for (const d of new Set(st.remaining)) {
        for (const m of stepMoves(st, d)) {
          extended = true;
          const n = clone(st);
          applyStep(n, m);
          dfs(n, seq.concat([m]));
        }
      }
    }
    if (!extended) {
      if (seq.length > best) {
        best = seq.length;
        out = [];
      }
      if (seq.length === best) out.push(seq);
    }
  })(s, []);

  // Yalnız bir zər oynanırsa və zərlər fərqlidirsə, böyük zər məcburidir.
  const [d1, d2] = s.dice;
  if (best === 1 && d1 !== d2 && s.remaining.length === 2) {
    const big = Math.max(...out.map((q) => q[0].die));
    out = out.filter((q) => q[0].die === big);
  }
  return { length: best, sequences: out };
}

function legalMoves(s) {
  if (s.phase !== 'move') return [];
  const { length, sequences } = maximalSequences(s);
  if (length === 0) return [];
  const seen = new Set();
  const moves = [];
  for (const q of sequences) {
    const m = q[0];
    const k = `${m.from}-${m.to}-${m.die}`;
    if (!seen.has(k)) {
      seen.add(k);
      moves.push(m);
    }
  }
  return moves;
}

function roll(s, rng = Math.random, forced = null) {
  if (s.phase !== 'roll') throw new Error('Zər atmaq vaxtı deyil');
  const n = clone(s);
  const d = forced || [1 + Math.floor(rng() * 6), 1 + Math.floor(rng() * 6)];
  n.dice = d.slice();
  n.remaining = d[0] === d[1] ? [d[0], d[0], d[0], d[0]] : d.slice();
  n.headMoves = 0;
  const first = n.turnCount[n.turn] === 0;
  n.headLimit = first && d[0] === d[1] && FIRST_TURN_TWO_HEAD.includes(d[0]) ? 2 : 1;
  n.phase = 'move';
  n.passed = false;
  n.passedDice = null;
  if (legalMoves(n).length === 0) {
    endTurn(n);
    n.passed = true; // gediş yoxdur, növbə keçdi
    n.passedDice = d.slice(); // interfeys atılmış zərləri göstərə bilsin
  }
  return n;
}

function play(s, move) {
  if (s.phase !== 'move') throw new Error('Gediş vaxtı deyil');
  const ok = legalMoves(s).find((m) => m.from === move.from && m.die === move.die);
  if (!ok) throw new Error('Qadağan olunmuş gediş');
  const n = clone(s);
  applyStep(n, ok);
  if (n.phase === 'over') return n;
  if (n.remaining.length === 0 || legalMoves(n).length === 0) endTurn(n);
  return n;
}

module.exports = {
  newGame, roll, play, legalMoves, clone, other,
  maximalSequences, applyStep,
  N, CHECKERS, HOME_START,
};
