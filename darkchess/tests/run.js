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

test('AI at Normal depth avoids flipping directly next to an enemy General when a safe flip exists', () => {
  const s = emptyState(['b', 'r'], 1); // Red to move
  s.board[9] = { rank: B.RANK.ADVISOR, color: 'r', faceUp: false }; // (1,1) next to Black General & Soldier
  s.board[10] = { rank: B.RANK.GENERAL, color: 'b', faceUp: true };
  s.board[1] = { rank: B.RANK.SOLDIER, color: 'b', faceUp: true };
  s.board[31] = { rank: B.RANK.CHARIOT, color: 'r', faceUp: false }; // safe corner
  s.board[24] = { rank: B.RANK.SOLDIER, color: 'r', faceUp: true };
  syncCaptured(s);

  for (let seed = 1; seed <= 10; seed++) {
    const m = AI.chooseMove(s, { depth: 2, rng: seededRng(seed) });
    assert.deepEqual(m, { type: 'flip', index: 31 });
  }
});

test('qsearch recognizes terminal no-legal-move win after a forcing capture sequence', () => {
  // Depth 1: Red moves (0,2)->(0,1) capturing Black Horse? No, test a 2-capture sequence inside qsearch:
  // Red (turn 1) has Horse at (0,0) and Chariot at (0,3) [far].
  // Black has ONLY 2 pieces: Horse at (0,1) and Horse at (0,2).
  // Actually simpler: Red has 2 options at depth=1 (so ply 1 is depth=0 -> qsearch):
  // Option A: Red General at (3,7) captures Black Advisor at (3,6) (+8 material), leaving Black Horse at (0,1) alive.
  // Option B: Red Horse at (0,0) captures Black Horse at (0,1) (+3 material), which is followed in qsearch by
  // Black's ONLY piece (Advisor at 3,6) capturing... wait, make Black's last piece eliminated on capture 2 inside qsearch!
  // Let Red have Soldier(0,0) and General(0,2); Black has General(0,1) [ONLY Black piece!].
  // At depth=1, Red capturing (0,0)x(0,1) already hits search(depth=0) terminal check.
  // To test INSIDE qsearch (qd < QDEPTH): Red has Cannon at (0,0), screen at (0,1) [Red Horse], Black Chariot at (0,2),
  // Black Advisor at (0,3)? Make Red lose its last piece on ply 2 inside qsearch vs survive!
  // Red (turn 1) has ONLY 1 piece: Chariot at (0,1).
  // Black has Horse at (0,0) [Red can capture] and General at (0,2) [immediately recaptures Red's ONLY piece in qsearch -> Red loses!].
  // Red also has a quiet move (0,1)->(1,1) to escape Black General!
  // Without terminal detection in qsearch, at depth=1:
  //   - Capture (0,1)x(0,0): Red wins Horse (+3), Black General can't reach (0,0), wait — put Black General at (1,0)!
  //   - Capture (0,1)x(0,0): Red wins Horse (+3), then in qsearch Black General (1,0)x(0,0) captures Red's LAST piece!
  //     Material net = -4 + 3 = -1 (looks fine if Red had no other choice, or compared to losing a piece worth 8).
  //   Let Red ALSO have an Elephant (worth 5.5) pinned? No, if Red has only 1 piece (Soldier worth 2):
  //   Black has General at (0,0) [worth 11!] and Advisor at (1,0) [worth 8].
  //   If Red Soldier (0,1) captures Black General (0,0), in qsearch Black Advisor (1,0) captures Red's LAST piece (0,0):
  //   Static material change = +11 - 2 = +9 (looks HUGE!), BUT Red has 0 pieces left -> INSTANT LOSS (-10000)!
  //   Whereas moving Red Soldier (0,1)->(0,2) survives!
  const s = emptyState(['b', 'r'], 1); // Red to move
  s.board[0] = { rank: B.RANK.GENERAL, color: 'b', faceUp: true };  // (0,0) worth 11
  s.board[8] = { rank: B.RANK.ADVISOR, color: 'b', faceUp: true };  // (1,0) guards (0,0)
  s.board[1] = { rank: B.RANK.SOLDIER, color: 'r', faceUp: true };  // (0,1) Red's ONLY piece!
  syncCaptured(s);

  // At depth=1, capturing General at (0,0) enters search(depth=0) -> qsearch -> Black Advisor recaptures -> Red has 0 moves (LOSS).
  // Red MUST NOT commit suicide by capturing the General; it should flee to (0,2) or (1,1).
  const m = AI.chooseMove(s, { depth: 1, rng: seededRng(1) });
  assert.equal(m.type, 'move', `Expected Red to flee instead of suiciding last piece, got ${JSON.stringify(m)}`);
});

test('chooseMove does not mutate input state', () => {
  const g = B.createGame(seededRng(77));
  for (let i = 0; i < 8; i++) {
    B.applyMove(g, B.getLegalMoves(g)[i % B.getLegalMoves(g).length]);
  }
  const before = JSON.stringify(g);
  const m = AI.chooseMove(g, { depth: 3, rng: seededRng(5) });
  assert.ok(m);
  assert.equal(JSON.stringify(g), before);
  assert.equal('_k' in m, false);
});

test('chooseMove respects timeLimitMs budget and returns a legal move', () => {
  const g = B.createGame(seededRng(101));
  for (let i = 0; i < 10; i++) {
    B.applyMove(g, B.getLegalMoves(g)[i % B.getLegalMoves(g).length]);
  }
  const legal = B.getLegalMoves(g);
  const m = AI.chooseMove(g, { depth: 6, timeLimitMs: 30, rng: seededRng(2) });
  assert.ok(m);
  assert.equal(legal.some(x => JSON.stringify(x) === JSON.stringify(m)), true);
});

test('evaluate adjusts Soldier and General value based on remaining threats and rewards endgame proximity', () => {
  // Soldier is worth more when enemy General is alive than when it is gone
  const sWithGen = emptyState(['r', 'b'], 0);
  sWithGen.board[0] = { rank: B.RANK.SOLDIER, color: 'r', faceUp: true };
  sWithGen.board[31] = { rank: B.RANK.GENERAL, color: 'b', faceUp: true };
  syncCaptured(sWithGen);
  const sNoGen = emptyState(['r', 'b'], 0);
  sNoGen.board[0] = { rank: B.RANK.SOLDIER, color: 'r', faceUp: true };
  sNoGen.board[31] = { rank: B.RANK.CHARIOT, color: 'b', faceUp: true };
  syncCaptured(sNoGen);
  // Compare Red Soldier marginal value by adding a second Red Soldier to each
  const baseWith = AI.evaluate(sWithGen, AI.computePool(sWithGen), 0);
  sWithGen.board[16] = { rank: B.RANK.SOLDIER, color: 'r', faceUp: true };
  syncCaptured(sWithGen);
  const deltaWith = AI.evaluate(sWithGen, AI.computePool(sWithGen), 0) - baseWith;

  const baseNo = AI.evaluate(sNoGen, AI.computePool(sNoGen), 0);
  sNoGen.board[16] = { rank: B.RANK.SOLDIER, color: 'r', faceUp: true };
  syncCaptured(sNoGen);
  const deltaNo = AI.evaluate(sNoGen, AI.computePool(sNoGen), 0) - baseNo;
  assert.ok(deltaWith > deltaNo + 0.5, `Expected Soldier delta with enemy General (${deltaWith}) > without (${deltaNo})`);

  // Endgame proximity: Red Chariot closer to Black Horse scores higher than far away
  const sNear = emptyState(['r', 'b'], 0);
  sNear.board[9] = { rank: B.RANK.CHARIOT, color: 'r', faceUp: true };   // (1,1)
  sNear.board[11] = { rank: B.RANK.HORSE, color: 'b', faceUp: true };    // (1,3), dist 2
  syncCaptured(sNear);
  const sFar = emptyState(['r', 'b'], 0);
  sFar.board[9] = { rank: B.RANK.CHARIOT, color: 'r', faceUp: true };    // (1,1)
  sFar.board[14] = { rank: B.RANK.HORSE, color: 'b', faceUp: true };     // (1,6), dist 5
  syncCaptured(sFar);
  assert.ok(
    AI.evaluate(sNear, AI.computePool(sNear), 0) > AI.evaluate(sFar, AI.computePool(sFar), 0),
    'Expected predator closer to prey in endgame to score higher',
  );
});

test('AI resignation triggers only when hopeless and enabled, never while hidden pieces remain', () => {
  // 1) All pieces revealed, Red has only 1 Soldier vs Black General + Advisor + Chariot
  //    Wait: Red Soldier CAN capture Black General, so use Red Soldier vs Black Advisor + Chariot + Elephant (zero counterplay + huge deficit).
  const hopeless = emptyState(['b', 'r'], 1); // Red to move
  hopeless.board[0] = { rank: B.RANK.SOLDIER, color: 'r', faceUp: true };
  hopeless.board[10] = { rank: B.RANK.ADVISOR, color: 'b', faceUp: true };
  hopeless.board[11] = { rank: B.RANK.CHARIOT, color: 'b', faceUp: true };
  hopeless.board[12] = { rank: B.RANK.ELEPHANT, color: 'b', faceUp: true };
  syncCaptured(hopeless);

  // Disabled by default -> returns normal move
  const mDisabled = AI.chooseMove(hopeless, { depth: 2, rng: seededRng(1) });
  assert.notEqual(mDisabled.type, 'resign');

  // Enabled -> resigns
  const mEnabled = AI.chooseMove(hopeless, { depth: 2, allowResign: true, rng: seededRng(1) });
  assert.deepEqual(mEnabled, { type: 'resign' });

  // Applying resign ends game with opponent as winner
  const afterResign = B.cloneState(hopeless);
  B.applyMove(afterResign, mEnabled);
  assert.deepEqual(afterResign.result, { winner: 0, reason: 'resigned' });

  // 2) Same deficit, but with a face-down piece still on the board -> must NOT resign
  const withHidden = B.cloneState(hopeless);
  withHidden.board[31] = { rank: B.RANK.GENERAL, color: 'r', faceUp: false };
  syncCaptured(withHidden);
  const mHidden = AI.chooseMove(withHidden, { depth: 2, allowResign: true, rng: seededRng(1) });
  assert.notEqual(mHidden.type, 'resign');

  // 3) Near 40-quiet-ply draw -> must NOT resign
  const nearDraw = B.cloneState(hopeless);
  nearDraw.quietPlies = B.QUIET_PLY_LIMIT - 4;
  const mNearDraw = AI.chooseMove(nearDraw, { depth: 2, allowResign: true, rng: seededRng(1) });
  assert.notEqual(mNearDraw.type, 'resign');
});

console.log(`\nTotal: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
