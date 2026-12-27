'use strict';

const assert = require('node:assert/strict');
const B = require('../engine.js');
const AI = require('../ai.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err.stack || err.message}`);
  }
}

function seededRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function emptyState(colors = ['r', 'b'], turn = 0) {
  const s = B.createGame(seededRng(1));
  s.board.fill(null);
  s.colors = colors.slice();
  s.turn = turn;
  s.captured = { r: [], b: [] };
  s.quietPlies = 0;
  s.chase = [{ pos: null, count: 0 }, { pos: null, count: 0 }];
  s.result = null;
  return s;
}

// Fill captured arrays so that board + captured equals a full 32-piece set.
function syncCaptured(state) {
  const counts = { r: B.RANK_COUNTS.slice(), b: B.RANK_COUNTS.slice() };
  for (const p of state.board) {
    if (p) counts[p.color][p.rank]--;
  }
  state.captured = { r: [], b: [] };
  for (const c of ['r', 'b']) {
    for (let r = 0; r < 7; r++) {
      for (let k = 0; k < counts[c][r]; k++) state.captured[c].push(r);
    }
  }
  return state;
}

console.log('Engine tests:');

test('createGame produces 32 face-down pieces with exact rank counts', () => {
  const g = B.createGame(seededRng(123));
  assert.equal(g.board.length, 32);
  const counts = { r: Array(7).fill(0), b: Array(7).fill(0) };
  for (const p of g.board) {
    assert.equal(p.faceUp, false);
    counts[p.color][p.rank]++;
  }
  assert.deepEqual(counts.r, B.RANK_COUNTS);
  assert.deepEqual(counts.b, B.RANK_COUNTS);
  assert.equal(B.getLegalMoves(g).length, 32);
});

test('first flip assigns colors to both players', () => {
  const g = B.createGame(seededRng(7));
  const targetColor = g.board[5].color;
  B.applyMove(g, { type: 'flip', index: 5 });
  assert.equal(g.board[5].faceUp, true);
  assert.equal(g.colors[0], targetColor);
  assert.equal(g.colors[1], B.otherColor(targetColor));
  assert.equal(g.turn, 1);
  assert.equal(g.quietPlies, 0);
});

test('capture hierarchy including General vs Soldier exception and Cannon rule', () => {
  const R = B.RANK;
  // Normal hierarchy: equal or lower rank (except General vs Soldier, and Cannon)
  assert.equal(B.canCapture({ rank: R.GENERAL }, { rank: R.GENERAL }), true);
  assert.equal(B.canCapture({ rank: R.GENERAL }, { rank: R.ADVISOR }), true);
  assert.equal(B.canCapture({ rank: R.GENERAL }, { rank: R.CANNON }), true);
  assert.equal(B.canCapture({ rank: R.GENERAL }, { rank: R.SOLDIER }), false);

  assert.equal(B.canCapture({ rank: R.SOLDIER }, { rank: R.GENERAL }), true);
  assert.equal(B.canCapture({ rank: R.SOLDIER }, { rank: R.SOLDIER }), true);
  assert.equal(B.canCapture({ rank: R.SOLDIER }, { rank: R.ADVISOR }), false);
  assert.equal(B.canCapture({ rank: R.SOLDIER }, { rank: R.CANNON }), false);

  assert.equal(B.canCapture({ rank: R.ADVISOR }, { rank: R.GENERAL }), false);
  assert.equal(B.canCapture({ rank: R.ADVISOR }, { rank: R.ADVISOR }), true);
  assert.equal(B.canCapture({ rank: R.ADVISOR }, { rank: R.SOLDIER }), true);

  // Cannons never capture adjacently
  for (let r = 0; r < 7; r++) {
    assert.equal(B.canCapture({ rank: R.CANNON }, { rank: r }), false);
  }
});

test('Cannon jumps exactly one screen (face-up or face-down) to capture any face-up enemy', () => {
  const s = emptyState(['r', 'b'], 0);
  // Row 0: [Red Cannon @ 0] [Empty @ 1] [Face-down @ 2] [Black General @ 3] [Black Soldier @ 4]
  s.board[0] = { rank: B.RANK.CANNON, color: 'r', faceUp: true };
  s.board[2] = { rank: B.RANK.HORSE, color: 'b', faceUp: false };
  s.board[3] = { rank: B.RANK.GENERAL, color: 'b', faceUp: true };
  s.board[4] = { rank: B.RANK.SOLDIER, color: 'b', faceUp: true };
  // Also place adjacent Black Soldier at (1,0) = 8; Cannon must NOT capture adjacently
  s.board[8] = { rank: B.RANK.SOLDIER, color: 'b', faceUp: true };
  // Place face-down enemy at (2,0) = 16 behind screen (1,0): Cannon must NOT capture face-down
  s.board[16] = { rank: B.RANK.CHARIOT, color: 'b', faceUp: false };
  syncCaptured(s);

  const moves = B.getLegalMoves(s).filter(m => m.from === 0);
  const caps = moves.filter(m => m.type === 'capture').map(m => m.to);
  assert.deepEqual(caps, [3]); // only Black General at 3, not 4, 8, or 16
  const plain = moves.filter(m => m.type === 'move').map(m => m.to);
  assert.deepEqual(plain, [1]);
});

test('no-legal-moves loss takes precedence over 40-quiet-ply draw', () => {
  const s = emptyState(['r', 'b'], 0);
  // Red Chariot at (0,0), Red Advisor at (1,1) -> moves to (1,0) trapping Black Soldier at (0,1)?
  // Easier: Black has 1 Soldier at (0,0), Red has Soldiers at (0,2) and (1,0), quietPlies = 39.
  // Wait: Red General at (1,0) cannot capture Black Soldier at (0,0), so Black Soldier could capture General!
  // Use Red Advisor at (1,0) and Red Elephant at (0,2): when Elephant moves (0,2)->(0,1), Black Soldier at (0,0)
  // is surrounded by Red Advisor (1,0) and Red Elephant (0,1) — Black has 0 legal moves on ply 40!
  s.board[0] = { rank: B.RANK.SOLDIER, color: 'b', faceUp: true };
  s.board[8] = { rank: B.RANK.ADVISOR, color: 'r', faceUp: true };
  s.board[2] = { rank: B.RANK.ELEPHANT, color: 'r', faceUp: true };
  s.quietPlies = B.QUIET_PLY_LIMIT - 1;
  syncCaptured(s);

  B.applyMove(s, { type: 'move', from: 2, to: 1 });
  assert.equal(s.quietPlies, B.QUIET_PLY_LIMIT);
  assert.deepEqual(s.result, { winner: 0, reason: 'no legal moves' });
});

test('40 consecutive quiet plies triggers a draw when opponent still has moves', () => {
  const s = emptyState(['r', 'b'], 0);
  s.board[0] = { rank: B.RANK.HORSE, color: 'r', faceUp: true };
  s.board[31] = { rank: B.RANK.HORSE, color: 'b', faceUp: true };
  s.quietPlies = B.QUIET_PLY_LIMIT - 1;
  syncCaptured(s);

  B.applyMove(s, { type: 'move', from: 0, to: 1 });
  assert.deepEqual(s.result, {
    winner: null,
    reason: `${B.QUIET_PLY_LIMIT} moves without a flip or capture`,
  });
});

test('anti-perpetual-chase blocks plain moves after 3 attacking moves, allows captures, and waives if no other move', () => {
  const s = emptyState(['r', 'b'], 0);
  // Red Chariot chases Black Soldier across row 0
  s.board[0] = { rank: B.RANK.CHARIOT, color: 'r', faceUp: true };
  s.board[2] = { rank: B.RANK.SOLDIER, color: 'b', faceUp: true };
  // Give Red a second piece so anti-chase is NOT waived
  s.board[24] = { rank: B.RANK.SOLDIER, color: 'r', faceUp: true };
  syncCaptured(s);

  // Attack 1: Red 0->1 (threatens 2), Black 2->3
  B.applyMove(s, { type: 'move', from: 0, to: 1 });
  assert.equal(s.chase[0].count, 1);
  B.applyMove(s, { type: 'move', from: 2, to: 3 });

  // Attack 2: Red 1->2 (threatens 3), Black 3->4
  B.applyMove(s, { type: 'move', from: 1, to: 2 });
  assert.equal(s.chase[0].count, 2);
  B.applyMove(s, { type: 'move', from: 3, to: 4 });

  // Attack 3: Red 2->3 (threatens 4), Black 4->5
  B.applyMove(s, { type: 'move', from: 2, to: 3 });
  assert.equal(s.chase[0].count, 3);
  B.applyMove(s, { type: 'move', from: 4, to: 5 });

  // Now Red Chariot at 3 is blocked from plain moves, because Red Soldier at 24 has moves
  assert.equal(B.isChaseBlocked(s, 3), true);
  const redMoves = B.getLegalMoves(s);
  assert.equal(redMoves.some(m => m.type === 'move' && m.from === 3), false);
  assert.equal(redMoves.some(m => m.type === 'move' && m.from === 24), true);

  // If Black stays adjacent (at 4), capturing with the chasing piece IS still allowed
  const sCap = B.cloneState(s);
  sCap.board[4] = sCap.board[5];
  sCap.board[5] = null;
  const capMoves = B.getLegalMoves(sCap);
  assert.equal(capMoves.some(m => m.type === 'capture' && m.from === 3 && m.to === 4), true);

  // If Red has no other piece, anti-chase is waived so Chariot can still move
  const sWaived = B.cloneState(s);
  sWaived.board[24] = null;
  assert.equal(B.isChaseBlocked(sWaived, 3), false);
  assert.equal(B.getLegalMoves(sWaived).some(m => m.type === 'move' && m.from === 3), true);
});

console.log('\nAI tests:');

test('AI never peeks at face-down pieces (imperfect information invariant)', () => {
  const rngInit = seededRng(2026);
  const g1 = B.createGame(rngInit);
  // Play 6 plies to reach a rich mid-opening position with many face-down pieces
  for (let i = 0; i < 6; i++) {
    const moves = B.getLegalMoves(g1);
    B.applyMove(g1, moves[i % moves.length]);
  }
  const g2 = B.cloneState(g1);
  // Permute ALL face-down pieces in g2 arbitrarily
  const hiddenIndices = [];
  for (let i = 0; i < B.CELLS; i++) {
    if (g2.board[i] && !g2.board[i].faceUp) hiddenIndices.push(i);
  }
  assert.ok(hiddenIndices.length >= 20);
  // Reverse the hidden pieces
  for (let a = 0, b = hiddenIndices.length - 1; a < b; a++, b--) {
    const ia = hiddenIndices[a], ib = hiddenIndices[b];
    [g2.board[ia], g2.board[ib]] = [g2.board[ib], g2.board[ia]];
  }

  for (const depth of [2, 4]) {
    const m1 = AI.chooseMove(g1, { depth, rng: seededRng(99) });
    const m2 = AI.chooseMove(g2, { depth, rng: seededRng(99) });
    assert.deepEqual(m1, m2, `AI move differed at depth ${depth} when hidden pieces were permuted`);
  }
});

test('AI always returns a legal move across full simulated games', () => {
  const rng = seededRng(55);
  const g = B.createGame(rng);
  let plies = 0;
  while (!g.result && plies < 120) {
    const legal = B.getLegalMoves(g);
    const move = AI.chooseMove(g, { depth: 2, rng });
    assert.ok(move, 'chooseMove returned null while game active');
    const isLegal = legal.some(m => JSON.stringify(m) === JSON.stringify(move));
    assert.equal(isLegal, true, `AI returned illegal move: ${JSON.stringify(move)}`);
    B.applyMove(g, move);
    plies++;
  }
  assert.ok(plies > 0);
});

test('AI takes an immediate winning capture', () => {
  const s = emptyState(['r', 'b'], 1); // Black to move
  s.board[0] = { rank: B.RANK.GENERAL, color: 'r', faceUp: true };
  s.board[1] = { rank: B.RANK.SOLDIER, color: 'b', faceUp: true };
  s.board[31] = { rank: B.RANK.CHARIOT, color: 'b', faceUp: true };
  syncCaptured(s);

  const m = AI.chooseMove(s, { depth: 2, rng: seededRng(1) });
  assert.deepEqual(m, { type: 'capture', from: 1, to: 0 });
});

console.log(`\nTotal: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
