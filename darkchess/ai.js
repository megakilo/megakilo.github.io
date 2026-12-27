'use strict';

// Banqi AI — expectiminimax over imperfect information.
// Face-down pieces are never inspected: flips are chance nodes averaged over
// the pool of unrevealed pieces (everything not face-up and not captured),
// so the AI plays with exactly the information a human would have.
(function (global) {
  const B = (typeof module !== 'undefined' && module.exports)
    ? require('./engine.js')
    : global.Banqi;

  // Indexed by rank: Soldier, Cannon, Horse, Chariot, Elephant, Advisor, General.
  const VALUES = [2, 7, 3, 4, 5.5, 8, 11];
  const WIN = 10000;
  const HIDDEN_DISCOUNT = 0.9;
  const MOBILITY_WEIGHT = 0.04;
  // Max plies a quiescence search chases a capture sequence past the horizon.
  const QDEPTH = 6;

  function computePool(state) {
    const pool = { r: B.RANK_COUNTS.slice(), b: B.RANK_COUNTS.slice() };
    for (const p of state.board) if (p && p.faceUp) pool[p.color][p.rank]--;
    for (const c of ['r', 'b']) for (const rank of state.captured[c]) pool[c][rank]--;
    return pool;
  }

  // Count moves + captures (weighted) available to `color`; flips excluded
  // since both sides always share them.
  function countMoves(state, color) {
    const b = state.board;
    let n = 0;
    for (let i = 0; i < B.CELLS; i++) {
      const p = b[i];
      if (!p || !p.faceUp || p.color !== color) continue;
      const r = (i / B.COLS) | 0, c = i % B.COLS;
      for (const [dr, dc] of B.DIRS) {
        const rr = r + dr, cc = c + dc;
        if (rr < 0 || rr >= B.ROWS || cc < 0 || cc >= B.COLS) continue;
        const q = b[rr * B.COLS + cc];
        if (!q) n += 1;
        else if (q.faceUp && q.color !== color && B.canCapture(p, q)) n += 2;
      }
      if (p.rank === B.RANK.CANNON) {
        for (const [dr, dc] of B.DIRS) {
          let rr = r + dr, cc = c + dc, screened = false;
          while (rr >= 0 && rr < B.ROWS && cc >= 0 && cc < B.COLS) {
            const q = b[rr * B.COLS + cc];
            if (q) {
              if (!screened) screened = true;
              else {
                if (q.faceUp && q.color !== color) n += 2;
                break;
              }
            }
            rr += dr; cc += dc;
          }
        }
      }
    }
    return n;
  }

  function evaluate(state, pool, me) {
    const myColor = state.colors[me];
    if (!myColor) return 0;
    const oppColor = B.otherColor(myColor);
    let score = 0;
    for (const p of state.board) {
      if (p && p.faceUp) score += p.color === myColor ? VALUES[p.rank] : -VALUES[p.rank];
    }
    for (let rank = 0; rank < 7; rank++) {
      score += (pool[myColor][rank] - pool[oppColor][rank]) * VALUES[rank] * HIDDEN_DISCOUNT;
    }
    score += MOBILITY_WEIGHT * (countMoves(state, myColor) - countMoves(state, oppColor));
    return score;
  }

  // Fast terminal check: anti-chase is waived if no other move exists, so
  // any face-down piece, empty neighbor, or capture guarantees a legal move.
  function hasAnyLegalMove(state) {
    const b = state.board;
    const color = state.colors[state.turn];
    for (let i = 0; i < B.CELLS; i++) {
      const p = b[i];
      if (!p) continue;
      if (!p.faceUp) return true;
      if (!color || p.color !== color) continue;
      const r = (i / B.COLS) | 0, c = i % B.COLS;
      for (const [dr, dc] of B.DIRS) {
        const rr = r + dr, cc = c + dc;
        if (rr < 0 || rr >= B.ROWS || cc < 0 || cc >= B.COLS) continue;
        const q = b[rr * B.COLS + cc];
        if (!q || (q.faceUp && q.color !== color && B.canCapture(p, q))) return true;
      }
      if (p.rank === B.RANK.CANNON) {
        for (const [dr, dc] of B.DIRS) {
          let rr = r + dr, cc = c + dc, screened = false;
          while (rr >= 0 && rr < B.ROWS && cc >= 0 && cc < B.COLS) {
            const q = b[rr * B.COLS + cc];
            if (q) {
              if (!screened) screened = true;
              else {
                if (q.faceUp && q.color !== color) return true;
                break;
              }
            }
            rr += dr; cc += dc;
          }
        }
      }
    }
    return false;
  }

  // Capture-only move generator for quiescence search (anti-chase never blocks captures).
  function getCaptureMoves(state) {
    const moves = [];
    const b = state.board;
    const color = state.colors[state.turn];
    if (!color) return moves;
    for (let i = 0; i < B.CELLS; i++) {
      const p = b[i];
      if (!p || !p.faceUp || p.color !== color) continue;
      const r = (i / B.COLS) | 0, c = i % B.COLS;
      if (p.rank === B.RANK.CANNON) {
        for (const [dr, dc] of B.DIRS) {
          let rr = r + dr, cc = c + dc, screened = false;
          while (rr >= 0 && rr < B.ROWS && cc >= 0 && cc < B.COLS) {
            const j = rr * B.COLS + cc;
            const q = b[j];
            if (q) {
              if (!screened) screened = true;
              else {
                if (q.faceUp && q.color !== color) moves.push({ type: 'capture', from: i, to: j });
                break;
              }
            }
            rr += dr; cc += dc;
          }
        }
      } else {
        for (const [dr, dc] of B.DIRS) {
          const rr = r + dr, cc = c + dc;
          if (rr < 0 || rr >= B.ROWS || cc < 0 || cc >= B.COLS) continue;
          const j = rr * B.COLS + cc;
          const q = b[j];
          if (q && q.faceUp && q.color !== color && B.canCapture(p, q)) {
            moves.push({ type: 'capture', from: i, to: j });
          }
        }
      }
    }
    return moves;
  }

  // Order moves in place: captures by MVV-LVA, then plain moves, then flips.
  function orderMoves(state, moves) {
    const n = moves.length;
    if (n <= 1) return moves;
    const b = state.board;
    for (let i = 0; i < n; i++) {
      const m = moves[i];
      if (m.type === 'capture') {
        m._k = 1000 + VALUES[b[m.to].rank] * 10 - VALUES[b[m.from].rank];
      } else if (m.type === 'move') {
        m._k = 10;
      } else {
        m._k = 0;
      }
    }
    // Insertion sort is fast for small Banqi move lists (~5–30 moves) and zero-allocation.
    for (let i = 1; i < n; i++) {
      const cur = moves[i];
      const ck = cur._k;
      let j = i - 1;
      while (j >= 0 && moves[j]._k < ck) {
        moves[j + 1] = moves[j];
        j--;
      }
      moves[j + 1] = cur;
    }
    return moves;
  }

  // Value of `move` played from `state`, searching `depth` further plies.
  // Mutates `state` in place and restores it before returning.
  function moveValue(state, move, pool, depth, alpha, beta, me) {
    const mover = state.turn;
    const prevQuiet = state.quietPlies;
    const ch = state.chase[mover];
    const prevChasePos = ch.pos;
    const prevChaseCount = ch.count;

    if (move.type !== 'flip') {
      const b = state.board;
      const captured = b[move.to];
      b[move.to] = b[move.from];
      b[move.from] = null;
      if (move.type === 'capture') state.quietPlies = 0; else state.quietPlies++;
      B.updateChase(state, move);
      state.turn = 1 - mover;

      const v = search(state, pool, depth, alpha, beta, me);

      state.turn = mover;
      b[move.from] = b[move.to];
      b[move.to] = captured;
      state.quietPlies = prevQuiet;
      ch.pos = prevChasePos;
      ch.count = prevChaseCount;
      return v;
    }

    // Chance node: average over every piece the flipped one could be.
    let total = 0;
    for (const c of ['r', 'b']) for (let r = 0; r < 7; r++) total += pool[c][r];
    if (total === 0) return evaluate(state, pool, me); // shouldn't happen

    const b = state.board;
    const origPiece = b[move.index];
    const revealed = { rank: 0, color: 'r', faceUp: true };
    b[move.index] = revealed;
    state.quietPlies = 0;
    ch.pos = null;
    ch.count = 0;
    state.turn = 1 - mover;

    const nextDepth = depth > 2 ? depth - 2 : 0;
    let ev = 0;
    for (const color of ['r', 'b']) {
      revealed.color = color;
      for (let rank = 0; rank < 7; rank++) {
        const count = pool[color][rank];
        if (!count) continue;
        revealed.rank = rank;
        pool[color][rank]--;
        const v = search(state, pool, nextDepth, -Infinity, Infinity, me);
        pool[color][rank]++;
        ev += (count / total) * v;
      }
    }

    state.turn = mover;
    b[move.index] = origPiece;
    state.quietPlies = prevQuiet;
    ch.pos = prevChasePos;
    ch.count = prevChaseCount;
    return ev;
  }

  // Quiescence search: at the search horizon, keep resolving forcing capture
  // sequences (with a stand-pat option) so a position is never scored in the
  // middle of an exchange — otherwise a leaf reached right after a capture is
  // scored as if the recapture never happens (the horizon effect, acute in a
  // capture-dominated game). Flips are chance nodes and are excluded; only
  // captures extend the horizon. The pool is invariant across captures (a
  // capture never reveals a face-down piece), so it is threaded unchanged.
  function qsearch(state, pool, alpha, beta, me, qd) {
    if (!hasAnyLegalMove(state)) {
      const plyPenalty = QDEPTH - qd;
      return state.turn === me ? -(WIN - plyPenalty) : WIN - plyPenalty;
    }
    const stand = evaluate(state, pool, me);
    const maximizing = state.turn === me;
    if (maximizing) {
      if (stand >= beta) return stand;
      if (stand > alpha) alpha = stand;
    } else {
      if (stand <= alpha) return stand;
      if (stand < beta) beta = stand;
    }
    if (qd <= 0) return stand;
    const caps = getCaptureMoves(state);
    if (caps.length === 0) return stand;
    orderMoves(state, caps);
    const b = state.board;
    const mover = state.turn;
    const prevQuiet = state.quietPlies;
    const ch = state.chase[mover];
    const prevChasePos = ch.pos;
    const prevChaseCount = ch.count;

    let best = stand;
    for (let i = 0; i < caps.length; i++) {
      const m = caps[i];
      const captured = b[m.to];
      b[m.to] = b[m.from];
      b[m.from] = null;
      state.quietPlies = 0;
      ch.pos = null;
      ch.count = 0;
      state.turn = 1 - mover;

      const v = qsearch(state, pool, alpha, beta, me, qd - 1);

      state.turn = mover;
      b[m.from] = b[m.to];
      b[m.to] = captured;
      state.quietPlies = prevQuiet;
      ch.pos = prevChasePos;
      ch.count = prevChaseCount;

      if (maximizing) {
        if (v > best) best = v;
        if (best > alpha) alpha = best;
      } else {
        if (v < best) best = v;
        if (best < beta) beta = best;
      }
      if (alpha >= beta) break;
    }
    return best;
  }

  function search(state, pool, depth, alpha, beta, me) {
    // Terminal checks in the same order as engine.applyMove: a side with no
    // legal move has lost; only then is a quiet-ply exhaustion a draw. (Doing
    // the draw test first would score a lost position as a draw.)
    if (depth <= 0) {
      if (!hasAnyLegalMove(state)) {
        return state.turn === me ? -WIN : WIN;
      }
      if (state.quietPlies >= B.QUIET_PLY_LIMIT) return 0;
      return qsearch(state, pool, alpha, beta, me, QDEPTH);
    }
    const moves = B.getLegalMoves(state);
    if (moves.length === 0) {
      return state.turn === me ? -(WIN + depth) : WIN + depth;
    }
    if (state.quietPlies >= B.QUIET_PLY_LIMIT) return 0;
    orderMoves(state, moves);
    const maximizing = state.turn === me;
    let best = maximizing ? -Infinity : Infinity;
    for (let i = 0; i < moves.length; i++) {
      const v = moveValue(state, moves[i], pool, depth - 1, alpha, beta, me);
      if (maximizing) {
        if (v > best) best = v;
        if (best > alpha) alpha = best;
      } else {
        if (v < best) best = v;
        if (best < beta) beta = best;
      }
      if (alpha >= beta) break;
    }
    return best;
  }

  function chooseMove(state, opts = {}) {
    const depth = opts.depth ?? 4;
    const rng = opts.rng ?? Math.random;
    const moves = B.getLegalMoves(state);
    if (moves.length === 0) return null;
    if (state.colors[0] === null) {
      // Opening flip: nothing is known yet, pick any face-down piece.
      return moves[Math.floor(rng() * moves.length)];
    }
    if (moves.length === 1) return moves[0];
    const s = B.cloneState(state);
    const me = s.turn;
    const pool = computePool(s);
    let bestMoves = [], bestVal = -Infinity;
    // Pass alpha = bestVal - 1e-6 so inferior moves fail low strictly below
    // the 1e-9 tie-break window while tied or better moves get exact values.
    orderMoves(s, moves);
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const alpha = bestVal > -Infinity ? bestVal - 1e-6 : -Infinity;
      const v = moveValue(s, m, pool, depth - 1, alpha, Infinity, me);
      if (v > bestVal + 1e-9) {
        bestVal = v;
        bestMoves = [m];
      } else if (v > bestVal - 1e-9) {
        bestMoves.push(m);
      }
    }
    const chosen = bestMoves[Math.floor(rng() * bestMoves.length)];
    delete chosen._k;
    return chosen;
  }

  const BanqiAI = { chooseMove, evaluate, computePool, VALUES };
  if (typeof module !== 'undefined' && module.exports) module.exports = BanqiAI;
  global.BanqiAI = BanqiAI;
})(typeof window !== 'undefined' ? window : globalThis);
