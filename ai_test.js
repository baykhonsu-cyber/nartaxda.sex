'use strict';
const assert = require('assert');
const E = require('./engine');
const AI = require('./ai');

function match(levelW, levelB) {
  let s = E.newGame();
  let guard = 0;
  while (s.phase !== 'over' && guard++ < 5000) {
    if (s.phase === 'roll') s = E.roll(s);
    else s = AI.playTurn(s, s.turn === 'w' ? levelW : levelB);
  }
  assert.strictEqual(s.phase, 'over', 'oyun bitməlidir');
  return s;
}

function versus(a, b, games) {
  let aWins = 0, aPoints = 0, bPoints = 0;
  for (let g = 0; g < games; g++) {
    const aIsWhite = g % 2 === 0; // tərəfləri növbələşdir
    const s = match(aIsWhite ? a : b, aIsWhite ? b : a);
    const aWon = (s.winner === 'w') === aIsWhite;
    if (aWon) { aWins++; aPoints += s.points; } else bPoints += s.points;
  }
  console.log(`${a} vs ${b}: ${aWins}/${games} qələbə (xal ${aPoints}:${bPoints})`);
  return aWins / games;
}

const r1 = versus('hard', 'easy', 60);
const r2 = versus('hard', 'medium', 60);
const r3 = versus('medium', 'easy', 60);
assert.ok(r1 > 0.75, 'hard, easy-ni açıq-aydın üstələməlidir');
assert.ok(r3 > 0.55, 'medium, easy-dən güclü olmalıdır');
console.log('AI testləri keçdi.', { r1, r2, r3 });
