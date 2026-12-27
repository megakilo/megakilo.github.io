'use strict';

// Seeded self-play and timing benchmark for Banqi AI.
// Usage:
//   node tests/selfplay.js [--games 40] [--depth 2] [--depth-b 2] [--baseline path/to/old-ai.js]
//
// Each seed plays a paired match (A as player 0 / B as player 1, then swapped)
// on the exact same initial shuffle to eliminate first-mover and deal variance.
const path = require('node:path');
const B = require('../engine.js');
const currentAI = require('../ai.js');

function parseArgs(argv) {
  const opts = { games: 40, depthA: 2, depthB: null, baseline: null, seedStart: 1 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--games') opts.games = Number(argv[++i]);
    else if (a === '--depth') opts.depthA = Number(argv[++i]);
    else if (a === '--depth-b') opts.depthB = Number(argv[++i]);
    else if (a === '--baseline') opts.baseline = argv[++i];
    else if (a === '--seed') opts.seedStart = Number(argv[++i]);
  }
  if (opts.depthB === null) opts.depthB = opts.depthA;
  return opts;
}

function seededRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function playGame(ai0, depth0, ai1, depth1, seed) {
  const dealRng = seededRng(seed);
  const moveRng = seededRng(seed * 7919 + 17);
  const g = B.createGame(dealRng);
  const times = [0, 0];
  const counts = [0, 0];
  const maxMs = [0, 0];
  let plies = 0;

  while (!g.result && plies < 400) {
    const p = g.turn;
    const ai = p === 0 ? ai0 : ai1;
    const depth = p === 0 ? depth0 : depth1;
    const t0 = performance.now();
    const move = ai.chooseMove(g, { depth, rng: moveRng });
    const dt = performance.now() - t0;
    times[p] += dt;
    counts[p]++;
    if (dt > maxMs[p]) maxMs[p] = dt;
    if (!move) break;
    B.applyMove(g, move);
    plies++;
  }
  return { result: g.result, plies, times, counts, maxMs };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const aiA = currentAI;
  const aiB = opts.baseline ? require(path.resolve(opts.baseline)) : currentAI;

  const pairs = Math.max(1, Math.floor(opts.games / 2));
  let winsA = 0, winsB = 0, draws = 0;
  let totalTimeA = 0, totalMovesA = 0, peakA = 0;
  let totalTimeB = 0, totalMovesB = 0, peakB = 0;
  let totalPlies = 0;

  for (let i = 0; i < pairs; i++) {
    const seed = opts.seedStart + i;
    // Game 1: A is player 0, B is player 1
    const r1 = playGame(aiA, opts.depthA, aiB, opts.depthB, seed);
    if (!r1.result || r1.result.winner === null) draws++;
    else if (r1.result.winner === 0) winsA++;
    else winsB++;
    totalTimeA += r1.times[0]; totalMovesA += r1.counts[0]; peakA = Math.max(peakA, r1.maxMs[0]);
    totalTimeB += r1.times[1]; totalMovesB += r1.counts[1]; peakB = Math.max(peakB, r1.maxMs[1]);
    totalPlies += r1.plies;

    // Game 2: B is player 0, A is player 1 (same deal)
    const r2 = playGame(aiB, opts.depthB, aiA, opts.depthA, seed);
    if (!r2.result || r2.result.winner === null) draws++;
    else if (r2.result.winner === 1) winsA++;
    else winsB++;
    totalTimeB += r2.times[0]; totalMovesB += r2.counts[0]; peakB = Math.max(peakB, r2.maxMs[0]);
    totalTimeA += r2.times[1]; totalMovesA += r2.counts[1]; peakA = Math.max(peakA, r2.maxMs[1]);
    totalPlies += r2.plies;
  }

  const totalGames = pairs * 2;
  const labelB = opts.baseline ? path.basename(opts.baseline) : 'current';
  console.log(`Paired match (${totalGames} games): current(d=${opts.depthA}) vs ${labelB}(d=${opts.depthB})`);
  console.log(`  Score:  A=${winsA}  B=${winsB}  Draws=${draws}  (draw rate ${(100 * draws / totalGames).toFixed(1)}%)`);
  console.log(`  Plies:  avg ${(totalPlies / totalGames).toFixed(1)}`);
  console.log(`  Time A: avg ${(totalTimeA / totalMovesA).toFixed(2)}ms/move, peak ${peakA.toFixed(1)}ms`);
  console.log(`  Time B: avg ${(totalTimeB / totalMovesB).toFixed(2)}ms/move, peak ${peakB.toFixed(1)}ms`);
}

main();
