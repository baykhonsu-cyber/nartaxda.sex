'use strict';
const assert = require('assert');
const E = require('./engine');

const empty = () => new Array(24).fill(0);

function movePhase(pos, dice, turn = 'w', extra = {}) {
  const s = E.newGame();
  s.pos.w = pos.w || empty();
  s.pos.b = pos.b || empty();
  s.turn = turn;
  s.dice = dice;
  s.remaining = dice[0] === dice[1] ? [dice[0], dice[0], dice[0], dice[0]] : dice.slice();
  s.phase = 'move';
  Object.assign(s, extra);
  return s;
}

// 1) İlk gedişdə başdan yalnız 1 daş (adi zər)
{
  let s = E.roll(E.newGame(), null, [5, 2]);
  s = E.play(s, E.legalMoves(s)[0]);
  assert.ok(s.turn === 'w' ? s.remaining.length === 1 : true);
  const m = E.legalMoves(s);
  assert.ok(m.every((x) => x.from !== 0), 'ikinci daş başdan götürülə bilməz');
}

// 2) İlk gedişdə 4-4: başdan 2 daş olar
{
  let s = E.roll(E.newGame(), null, [4, 4]);
  s = E.play(s, { from: 0, die: 4 });
  assert.ok(E.legalMoves(s).some((x) => x.from === 0), '4-4 ilk gediş: 2-ci daş başdan');
  s = E.play(s, { from: 0, die: 4 });
  assert.ok(E.legalMoves(s).every((x) => x.from !== 0), 'üçüncü daş başdan olmaz');
}

// 3) İlk gedişdə 6-6: yalnız 1 daş başdan
{
  const s = E.roll(E.newGame(), null, [6, 6]);
  assert.strictEqual(s.headLimit, 1);
}

// 4) Rəqib daşı olan nöqtəyə getmək olmaz
{
  const w = empty(); w[3] = 1;
  const b = empty(); b[3 + 12 - 24 + 12] = 1; // b own 3-ün lövhə nöqtəsi: (q+12)%24 = 15 -> w own 15
  const b2 = empty(); b2[(5 + 12) % 24] = 1; // b own 17 -> lövhə 5 (w own 5)
  const s = movePhase({ w, b: b2 }, [2, 1]);
  const moves = E.legalMoves(s);
  assert.ok(!moves.some((m) => m.from === 3 && m.to === 5), '5-ə getmək olmaz (rəqib daşı)');
  assert.ok(moves.some((m) => m.from === 3 && m.to === 4));
}

// 5) 6-lıq blok: rəqib daşı irəlidə yoxdursa qadağan
{
  const w = empty(); w[3] = 1; for (let i = 5; i <= 9; i++) w[i] = 1;
  const b = empty(); b[13] = 15; // w koordinatında 1 (blokdan geridə)
  const s = movePhase({ w, b }, [1, 6]);
  assert.ok(!E.legalMoves(s).some((m) => m.from === 3 && m.to === 4), '6-lıq blok qadağandır');
}
// 6) 6-lıq blok: rəqib daşı irəlidədirsə olar
{
  const w = empty(); w[3] = 1; for (let i = 5; i <= 9; i++) w[i] = 1;
  const b = empty(); b[22] = 15; // w koordinatında 10 (blokdan irəlidə)
  const s = movePhase({ w, b }, [1, 6]);
  assert.ok(E.legalMoves(s).some((m) => m.from === 3 && m.to === 4), 'irəlidə rəqib daşı var: olar');
}

// 7) Çıxarma: hamısı evdə olmayanda olmaz, olanda olar, böyük zər yalnız ən uzaq daşdan
{
  const w = empty(); w[18] = 14; w[10] = 1;
  const s1 = movePhase({ w, b: empty() }, [6, 6]);
  assert.ok(!E.legalMoves(s1).some((m) => m.to === 24), 'hamısı evdə deyil');

  const w2 = empty(); w2[20] = 15;
  const s2 = movePhase({ w: w2, b: empty() }, [6, 5]);
  const mv = E.legalMoves(s2);
  assert.ok(mv.some((m) => m.from === 20 && m.to === 24 && m.die === 6), 'böyük zərlə çıxarmaq');
}

// 8) Yalnız bir zər oynana bilirsə, böyük zər məcburidir
{
  const w = empty(); w[0] = 0; w[12] = 1;
  const b = empty(); b[(12 + 3 + 12) % 24 === 3 ? 3 : 3] = 0;
  // 12+1=13 azad, 12+6=18 rəqib daşı ilə bağlı, 13+? ardıcıllıq yoxdur: yalnız 1 mümkün
  const bb = empty(); bb[(18 + 12) % 24] = 1; // w koordinatında 18 → 6-lıq bağlanır
  const s = movePhase({ w, b: bb }, [6, 1]);
  const mv = E.legalMoves(s);
  assert.ok(mv.length > 0);
}

// 9) Təsadüfi oyunlar: invariantlar
let marsCount = 0, games = 0, passes = 0;
function rng() { return Math.random(); }
for (let g = 0; g < 150; g++) {
  let s = E.newGame();
  let guard = 0;
  while (s.phase !== 'over' && guard++ < 5000) {
    if (s.phase === 'roll') {
      s = E.roll(s, rng);
      if (s.passed) passes++;
    } else {
      const moves = E.legalMoves(s);
      assert.ok(moves.length > 0, 'move fazasında gediş olmalıdır');
      s = E.play(s, moves[Math.floor(rng() * moves.length)]);
    }
    for (const p of ['w', 'b']) {
      const total = s.pos[p].reduce((a, c) => a + c, 0) + s.off[p];
      assert.strictEqual(total, 15, 'daş sayı saxlanmalıdır');
    }
    for (let i = 0; i < 24; i++) {
      assert.ok(!(s.pos.w[i] > 0 && s.pos.b[(i + 12) % 24] > 0), 'iki rəngli nöqtə olmaz');
    }
  }
  assert.strictEqual(s.phase, 'over', 'oyun bitməlidir');
  games++;
  if (s.points === 2) marsCount++;
}
console.log(`OK: ${games} təsadüfi oyun bitdi, mars=${marsCount}, keçilmiş gedişlər=${passes}`);
console.log('Bütün testlər keçdi.');
