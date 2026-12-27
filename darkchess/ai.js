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
  const EVAL_BOUND = 100; // Strict bound on |evaluate()| when no terminal loss is reachable.
  const HIDDEN_DISCOUNT = 0.9;
  const MOBILITY_WEIGHT = 0.04;
  // Dynamic value adjustments: Soldiers lose value once the enemy General is gone;
  // a General with no opposing Soldiers or Cannons left is much harder to contest.
  const SOLDIER_NO_GENERAL_VALUE = 1.1;
  const GENERAL_UNCONTESTED_BONUS = 2.0;
  // Endgame predator-prey proximity weight (active once all pieces are revealed)
  // so the winning side actively corners smaller enemy pieces instead of shuffling.
  const PROXIMITY_WEIGHT = 0.035;
  // Score threshold (with all pieces revealed) below which the AI considers the
  // game hopelessly lost and eligible to resign.
  const RESIGN_THRESHOLD = 15;
  // Max plies a quiescence search chases a capture sequence past the horizon.
  const QDEPTH = 6;

  // Transposition table (flat typed arrays, O(1) generation clear).
  const TT_BITS = 17;
  const TT_SIZE = 1 << TT_BITS;
  const TT_MASK = TT_SIZE - 1;
  const TT_EXACT = 1, TT_LOWER = 2, TT_UPPER = 3;
  const ttKey1 = new Uint32Array(TT_SIZE);
  const ttKey2 = new Uint32Array(TT_SIZE);
  const ttDepth = new Int8Array(TT_SIZE);
  const ttFlag = new Uint8Array(TT_SIZE);
  const ttVal = new Float64Array(TT_SIZE);
  const ttMove = new Int32Array(TT_SIZE);
  const ttGen = new Uint16Array(TT_SIZE);
  let curGen = 0;

  // Deterministic 64-bit Zobrist tables (pair of 32-bit unsigned ints).
  // Cell codes: 0 = empty, 1 = face-down (hidden rank/color NEVER hashed),
  // 2..8 = face-up Red 0..6, 9..15 = face-up Black 0..6.
  const zCell1 = new Uint32Array(32 * 16);
  const zCell2 = new Uint32Array(32 * 16);
  // Pool counts: color (0..1), rank (0..6), count (0..5) -> 84 entries.
  const zPool1 = new Uint32Array(2 * 7 * 6);
  const zPool2 = new Uint32Array(2 * 7 * 6);
  // Chase per player: player (0..1), pos (0..32, 32 = null), count (0..CHASE_LIMIT).
  const CHASE_SLOTS = 33 * (B.CHASE_LIMIT + 1);
  const zChase1 = new Uint32Array(2 * CHASE_SLOTS);
  const zChase2 = new Uint32Array(2 * CHASE_SLOTS);
  let zTurn1 = 0, zTurn2 = 0;

  (function initZobrist() {
    let s = 0x9e3779b9;
    function next32() {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      return s >>> 0;
    }
    for (let i = 0; i < zCell1.length; i++) { zCell1[i] = next32(); zCell2[i] = next32(); }
    for (let i = 0; i < zPool1.length; i++) { zPool1[i] = next32(); zPool2[i] = next32(); }
    for (let i = 0; i < zChase1.length; i++) { zChase1[i] = next32(); zChase2[i] = next32(); }
    zTurn1 = next32();
    zTurn2 = next32();
  })();

  function cellCode(p) {
    if (!p) return 0;
    if (!p.faceUp) return 1;
    return (p.color === 'r' ? 2 : 9) + p.rank;
  }

  function chaseSlot(player, pos, count) {
    const pIdx = pos === null ? 32 : pos;
    const cIdx = count >= B.CHASE_LIMIT ? B.CHASE_LIMIT : count;
    return player * CHASE_SLOTS + pIdx * (B.CHASE_LIMIT + 1) + cIdx;
  }

  function computeHash(state, pool) {
    let h1 = 0, h2 = 0;
    const b = state.board;
    for (let i = 0; i < B.CELLS; i++) {
      const code = cellCode(b[i]);
      if (code) {
        const idx = (i << 4) + code;
        h1 ^= zCell1[idx];
        h2 ^= zCell2[idx];
      }
    }
    for (let r = 0; r < 7; r++) {
      const cr = pool.r[r];
      const cb = pool.b[r];
      const ir = r * 6 + cr;
      const ib = 42 + r * 6 + cb;
      h1 ^= zPool1[ir] ^ zPool1[ib];
      h2 ^= zPool2[ir] ^ zPool2[ib];
    }
    if (state.chase) {
      for (let pl = 0; pl < 2; pl++) {
        const slot = chaseSlot(pl, state.chase[pl].pos, state.chase[pl].count);
        h1 ^= zChase1[slot];
        h2 ^= zChase2[slot];
      }
    }
    if (state.turn === 1) {
      h1 ^= zTurn1;
      h2 ^= zTurn2;
    }
    return [h1 >>> 0, h2 >>> 0];
  }

  function packMove(m) {
    if (!m) return 0;
    if (m.type === 'flip') return 1 + m.index;
    return 64 + (m.from << 5) + m.to;
  }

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
    const b = state.board;

    let myGen = pool[myColor][B.RANK.GENERAL];
    let oppGen = pool[oppColor][B.RANK.GENERAL];
    let myAntiGen = pool[myColor][B.RANK.SOLDIER] + pool[myColor][B.RANK.CANNON];
    let oppAntiGen = pool[oppColor][B.RANK.SOLDIER] + pool[oppColor][B.RANK.CANNON];
    let totalHidden = 0;
    for (let rank = 0; rank < 7; rank++) {
      totalHidden += pool.r[rank] + pool.b[rank];
    }

    let score = 0;
    let mySoldiers = 0, oppSoldiers = 0;
    let myGenUp = 0, oppGenUp = 0;
    for (let i = 0; i < B.CELLS; i++) {
      const p = b[i];
      if (!p || !p.faceUp) continue;
      const r = p.rank;
      if (p.color === myColor) {
        if (r === B.RANK.SOLDIER) { mySoldiers++; myAntiGen++; }
        else if (r === B.RANK.GENERAL) { myGenUp++; myGen++; }
        else {
          if (r === B.RANK.CANNON) myAntiGen++;
          score += VALUES[r];
        }
      } else {
        if (r === B.RANK.SOLDIER) { oppSoldiers++; oppAntiGen++; }
        else if (r === B.RANK.GENERAL) { oppGenUp++; oppGen++; }
        else {
          if (r === B.RANK.CANNON) oppAntiGen++;
          score -= VALUES[r];
        }
      }
    }

    const mySoldierVal = oppGen > 0 ? VALUES[B.RANK.SOLDIER] : SOLDIER_NO_GENERAL_VALUE;
    const oppSoldierVal = myGen > 0 ? VALUES[B.RANK.SOLDIER] : SOLDIER_NO_GENERAL_VALUE;
    const myGeneralVal = VALUES[B.RANK.GENERAL] + (oppAntiGen === 0 ? GENERAL_UNCONTESTED_BONUS : 0);
    const oppGeneralVal = VALUES[B.RANK.GENERAL] + (myAntiGen === 0 ? GENERAL_UNCONTESTED_BONUS : 0);

    score += mySoldiers * mySoldierVal - oppSoldiers * oppSoldierVal;
    score += myGenUp * myGeneralVal - oppGenUp * oppGeneralVal;

    for (let rank = 0; rank < 7; rank++) {
      const myV = rank === B.RANK.SOLDIER ? mySoldierVal
        : (rank === B.RANK.GENERAL ? myGeneralVal : VALUES[rank]);
      const oppV = rank === B.RANK.SOLDIER ? oppSoldierVal
        : (rank === B.RANK.GENERAL ? oppGeneralVal : VALUES[rank]);
      score += (pool[myColor][rank] * myV - pool[oppColor][rank] * oppV) * HIDDEN_DISCOUNT;
    }
    score += MOBILITY_WEIGHT * (countMoves(state, myColor) - countMoves(state, oppColor));

    // Endgame predator-prey proximity: once all pieces are revealed, nudge
    // dominant pieces toward strictly weaker enemy pieces to convert wins.
    if (totalHidden === 0) {
      let prox = 0;
      for (let i = 0; i < B.CELLS; i++) {
        const p = b[i];
        if (!p || !p.faceUp || p.rank === B.RANK.CANNON) continue;
        const r1 = (i / B.COLS) | 0, c1 = i % B.COLS;
        let minDist = 12;
        for (let j = 0; j < B.CELLS; j++) {
          const q = b[j];
          if (!q || !q.faceUp || q.color === p.color) continue;
          if (B.canCapture(p, q) && !B.canCapture(q, p)) {
            const d = Math.abs(r1 - ((j / B.COLS) | 0)) + Math.abs(c1 - (j % B.COLS));
            if (d < minDist) minDist = d;
          }
        }
        if (minDist < 12) {
          const bonus = 10 - minDist;
          prox += p.color === myColor ? bonus : -bonus;
        }
      }
      score += PROXIMITY_WEIGHT * prox;
    }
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

  // Order moves in place: TT best move first, then captures by MVV-LVA, then plain moves, then flips.
  function orderMoves(state, moves, bestPacked) {
    const n = moves.length;
    if (n <= 1) return moves;
    const b = state.board;
    for (let i = 0; i < n; i++) {
      const m = moves[i];
      if (bestPacked && packMove(m) === bestPacked) {
        m._k = 100000;
      } else if (m.type === 'capture') {
        m._k = 1000 + VALUES[b[m.to].rank] * 10 - VALUES[b[m.from].rank];
      } else if (m.type === 'move') {
        m._k = 10;
      } else {
        m._k = 0;
      }
    }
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

  // Search control state (time budget & node counter).
  let searchDeadline = 0;
  let searchAborted = false;
  let searchNodes = 0;

  function checkTime() {
    if (searchDeadline && (++searchNodes & 1023) === 0) {
      if (performance.now() >= searchDeadline) searchAborted = true;
    }
    return searchAborted;
  }

  // Value of `move` played from `state`, searching `depth` further plies.
  // Mutates `state` in place and restores it before returning.
  function moveValue(state, move, pool, depth, alpha, beta, me, h1, h2) {
    const mover = state.turn;
    const prevQuiet = state.quietPlies;
    const ch = state.chase[mover];
    const prevChasePos = ch.pos;
    const prevChaseCount = ch.count;
    const oldChaseSlot = chaseSlot(mover, prevChasePos, prevChaseCount);

    if (move.type !== 'flip') {
      const b = state.board;
      const piece = b[move.from];
      const captured = b[move.to];
      const fromCode = cellCode(piece);
      const toOldCode = cellCode(captured);

      b[move.to] = piece;
      b[move.from] = null;
      if (move.type === 'capture') state.quietPlies = 0; else state.quietPlies++;
      B.updateChase(state, move);
      state.turn = 1 - mover;

      const newChaseSlot = chaseSlot(mover, ch.pos, ch.count);
      const fi = (move.from << 4) + fromCode;
      const tiNew = (move.to << 4) + fromCode;
      let nh1 = h1 ^ zCell1[fi] ^ zCell1[tiNew] ^ zChase1[oldChaseSlot] ^ zChase1[newChaseSlot] ^ zTurn1;
      let nh2 = h2 ^ zCell2[fi] ^ zCell2[tiNew] ^ zChase2[oldChaseSlot] ^ zChase2[newChaseSlot] ^ zTurn2;
      if (toOldCode) {
        const tiOld = (move.to << 4) + toOldCode;
        nh1 ^= zCell1[tiOld];
        nh2 ^= zCell2[tiOld];
      }

      const v = search(state, pool, depth, alpha, beta, me, nh1 >>> 0, nh2 >>> 0);

      state.turn = mover;
      b[move.from] = piece;
      b[move.to] = captured;
      state.quietPlies = prevQuiet;
      ch.pos = prevChasePos;
      ch.count = prevChaseCount;
      return v;
    }

    // Chance node: average over every piece the flipped one could be, using
    // Star1 pruning with exact value bounds. Use flat parallel arrays to avoid
    // per-node object allocations.
    let total = 0;
    let outLen = 0;
    const outColor = new Uint8Array(14);
    const outRank = new Uint8Array(14);
    const outCount = new Uint8Array(14);
    for (let ci = 0; ci < 2; ci++) {
      const arr = ci === 0 ? pool.r : pool.b;
      for (let rank = 0; rank < 7; rank++) {
        const count = arr[rank];
        if (count) {
          total += count;
          // Insertion sort descending by count so highest-probability outcomes
          // shrink remaining uncertainty fastest for Star1 cutoffs.
          let j = outLen++;
          while (j > 0 && outCount[j - 1] < count) {
            outColor[j] = outColor[j - 1];
            outRank[j] = outRank[j - 1];
            outCount[j] = outCount[j - 1];
            j--;
          }
          outColor[j] = ci;
          outRank[j] = rank;
          outCount[j] = count;
        }
      }
    }
    if (total === 0) return evaluate(state, pool, me); // shouldn't happen

    const b = state.board;
    const origPiece = b[move.index];
    const revealed = { rank: 0, color: 'r', faceUp: true };
    b[move.index] = revealed;
    state.quietPlies = 0;
    ch.pos = null;
    ch.count = 0;
    state.turn = 1 - mover;

    const newChaseSlot = chaseSlot(mover, null, 0);
    const fdIdx = (move.index << 4) + 1;
    const baseH1 = (h1 ^ zCell1[fdIdx] ^ zChase1[oldChaseSlot] ^ zChase1[newChaseSlot] ^ zTurn1) >>> 0;
    const baseH2 = (h2 ^ zCell2[fdIdx] ^ zChase2[oldChaseSlot] ^ zChase2[newChaseSlot] ^ zTurn2) >>> 0;

    const nextDepth = depth > 2 ? depth - 2 : 0;
    // If more than `nextDepth` face-down pieces remain AFTER this flip, no
    // terminal no-legal-move loss (±WIN) can be reached anywhere in this
    // subtree (face-down pieces are always legal flips and cannot be captured),
    // so |v| is strictly bounded by EVAL_BOUND.
    const bound = (total - 1 > nextDepth) ? EVAL_BOUND : (WIN + 64);
    const L = -bound, U = bound;

    let ev = 0;
    let remProb = 1;
    for (let k = 0; k < outLen; k++) {
      const ci = outColor[k];
      const rank = outRank[k];
      const count = outCount[k];
      const p = count / total;
      remProb -= p;
      if (remProb < 0) remProb = 0;
      const A = (alpha - ev - remProb * U) / p;
      const Bv = (beta - ev - remProb * L) / p;
      if (A >= U) { ev = ev + (p + remProb) * U; break; }
      if (Bv <= L) { ev = ev + (p + remProb) * L; break; }
      const childAlpha = A > L ? A : L;
      const childBeta = Bv < U ? Bv : U;

      const color = ci === 0 ? 'r' : 'b';
      const arr = ci === 0 ? pool.r : pool.b;
      revealed.color = color;
      revealed.rank = rank;
      const oldPoolCount = arr[rank];
      arr[rank] = oldPoolCount - 1;

      const revCode = (ci === 0 ? 2 : 9) + rank;
      const revIdx = (move.index << 4) + revCode;
      const pBase = ci * 42 + rank * 6;
      const nh1 = (baseH1 ^ zCell1[revIdx] ^ zPool1[pBase + oldPoolCount] ^ zPool1[pBase + oldPoolCount - 1]) >>> 0;
      const nh2 = (baseH2 ^ zCell2[revIdx] ^ zPool2[pBase + oldPoolCount] ^ zPool2[pBase + oldPoolCount - 1]) >>> 0;

      const v = search(state, pool, nextDepth, childAlpha, childBeta, me, nh1, nh2);

      arr[rank] = oldPoolCount;

      if (searchAborted) {
        ev = 0;
        break;
      }
      ev += p * v;
      if (v <= childAlpha && childAlpha > L && ev + remProb * U <= alpha) {
        ev = ev + remProb * U;
        break;
      }
      if (v >= childBeta && childBeta < U && ev + remProb * L >= beta) {
        ev = ev + remProb * L;
        break;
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
    if (checkTime()) return 0;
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
    orderMoves(state, caps, 0);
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

      if (searchAborted) return 0;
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

  function search(state, pool, depth, alpha, beta, me, h1, h2) {
    if (checkTime()) return 0;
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

    const drawRisk = state.quietPlies + depth >= B.QUIET_PLY_LIMIT;
    const ttIdx = h1 & TT_MASK;
    let ttBestPacked = 0;
    if (!drawRisk && ttGen[ttIdx] === curGen && ttKey1[ttIdx] === h1 && ttKey2[ttIdx] === h2) {
      ttBestPacked = ttMove[ttIdx];
      if (ttDepth[ttIdx] >= depth) {
        const flag = ttFlag[ttIdx];
        const val = ttVal[ttIdx];
        if (flag === TT_EXACT) return val;
        if (flag === TT_LOWER) {
          if (val >= beta) return val;
          if (val > alpha) alpha = val;
        } else if (flag === TT_UPPER) {
          if (val <= alpha) return val;
          if (val < beta) beta = val;
        }
        if (alpha >= beta) return val;
      }
    }

    const moves = B.getLegalMoves(state);
    if (moves.length === 0) {
      return state.turn === me ? -(WIN + depth) : WIN + depth;
    }
    if (state.quietPlies >= B.QUIET_PLY_LIMIT) return 0;

    const origAlpha = alpha;
    const origBeta = beta;
    orderMoves(state, moves, ttBestPacked);
    const maximizing = state.turn === me;
    let best = maximizing ? -Infinity : Infinity;
    let bestMove = null;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const v = moveValue(state, m, pool, depth - 1, alpha, beta, me, h1, h2);
      if (searchAborted) return 0;
      if (maximizing) {
        if (v > best) { best = v; bestMove = m; }
        if (best > alpha) alpha = best;
      } else {
        if (v < best) { best = v; bestMove = m; }
        if (best < beta) beta = best;
      }
      if (alpha >= beta) break;
    }

    // Store in TT when not near the 40-ply draw horizon and not a depth-dependent win score.
    if (!drawRisk && !searchAborted && Math.abs(best) < WIN / 2) {
      let flag = TT_EXACT;
      if (best <= origAlpha) flag = TT_UPPER;
      else if (best >= origBeta) flag = TT_LOWER;
      ttKey1[ttIdx] = h1;
      ttKey2[ttIdx] = h2;
      ttDepth[ttIdx] = depth;
      ttFlag[ttIdx] = flag;
      ttVal[ttIdx] = best;
      ttMove[ttIdx] = packMove(bestMove);
      ttGen[ttIdx] = curGen;
    }
    return best;
  }

  function searchRoot(s, moves, pool, depth, me, h1, h2) {
    let bestMoves = [];
    let bestVal = -Infinity;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const alpha = bestVal > -Infinity ? bestVal - 1e-6 : -Infinity;
      const v = moveValue(s, m, pool, depth - 1, alpha, Infinity, me, h1, h2);
      if (searchAborted) return null;
      if (v > bestVal + 1e-9) {
        bestVal = v;
        bestMoves = [m];
      } else if (v > bestVal - 1e-9) {
        bestMoves.push(m);
      }
    }
    return { bestMoves, bestVal };
  }

  // Whether `myColor` has any remaining face-up piece capable of capturing any
  // remaining face-up enemy piece (a Cannon needs at least 3 pieces on the
  // board to have a screen).
  function hasCaptureCounterplay(state, myColor, oppColor) {
    const b = state.board;
    let totalPieces = 0;
    const mine = [];
    const opp = [];
    for (let i = 0; i < B.CELLS; i++) {
      const p = b[i];
      if (!p) continue;
      totalPieces++;
      if (!p.faceUp) return true; // hidden piece could always create counterplay
      if (p.color === myColor) mine.push(p);
      else if (p.color === oppColor) opp.push(p);
    }
    if (opp.length === 0) return true;
    for (let i = 0; i < mine.length; i++) {
      const a = mine[i];
      if (a.rank === B.RANK.CANNON) {
        if (totalPieces >= 3) return true;
        continue;
      }
      for (let j = 0; j < opp.length; j++) {
        if (B.canCapture(a, opp[j])) return true;
      }
    }
    return false;
  }

  // Decide whether the side to move should resign given its search `score`.
  // Never resigns while face-down pieces could still turn the game around
  // (except on a proven forced loss), nor when a 40-ply draw is imminent.
  function shouldResign(state, score, opts = {}) {
    if (!state || state.result || state.colors[0] === null) return false;
    if (score <= -WIN / 2) return true; // proven forced loss

    const pool = opts.pool || computePool(state);
    let totalHidden = 0;
    for (let r = 0; r < 7; r++) totalHidden += pool.r[r] + pool.b[r];
    if (totalHidden > 0) return false;

    // Don't resign when close to salvaging a 40-quiet-ply draw.
    if (state.quietPlies >= B.QUIET_PLY_LIMIT - 8) return false;

    const myColor = state.colors[state.turn];
    const oppColor = B.otherColor(myColor);
    const threshold = opts.resignThreshold ?? RESIGN_THRESHOLD;

    // No remaining piece can capture any enemy piece while behind.
    if (score <= -4 && !hasCaptureCounterplay(state, myColor, oppColor)) {
      return true;
    }

    // Overwhelming deficit with all pieces face-up (require consecutiveBadTurns
    // if the caller tracks streaks, default 1 so single-call checks work).
    const minBadTurns = opts.minBadTurns ?? 1;
    const badTurns = opts.badTurns ?? 1;
    return score <= -threshold && badTurns >= minBadTurns;
  }

  function chooseMoveDetailed(state, opts = {}) {
    const maxDepth = opts.depth ?? 4;
    const rng = opts.rng ?? Math.random;
    const timeLimitMs = opts.timeLimitMs ?? 0;
    const moves = B.getLegalMoves(state);
    if (moves.length === 0) return { move: null, score: -WIN, resign: false };
    if (state.colors[0] === null) {
      // Opening flip: nothing is known yet, pick any face-down piece.
      return { move: moves[Math.floor(rng() * moves.length)], score: 0, resign: false };
    }

    const s = B.cloneState(state);
    const me = s.turn;
    const pool = computePool(s);

    // Even when only 1 legal move exists, evaluate it if allowResign is enabled
    // so we can detect forced losses or hopeless endgames accurately.
    if (moves.length === 1 && !opts.allowResign) {
      return { move: moves[0], score: evaluate(s, pool, me), resign: false };
    }

    const [h1, h2] = computeHash(s, pool);
    curGen = (curGen + 1) & 0xffff;
    if (curGen === 0) {
      ttGen.fill(0);
      curGen = 1;
    }

    searchNodes = 0;
    searchAborted = false;
    searchDeadline = timeLimitMs > 0 ? performance.now() + timeLimitMs : 0;

    orderMoves(s, moves, 0);

    let result = null;
    // Use iterative deepening when a time budget is active so we always return
    // the deepest completed search within budget. For fixed-depth calls, run a
    // single cheap pre-pass at depth 2 (when maxDepth >= 5) to seed the PV move
    // without paying the full cost of depth 3 & 4 on flip-heavy boards.
    const depths = [];
    if (timeLimitMs > 0) {
      for (let d = Math.min(2, maxDepth); d <= maxDepth; d++) depths.push(d);
    } else if (maxDepth >= 5) {
      depths.push(2, maxDepth);
    } else {
      depths.push(maxDepth);
    }
    for (let di = 0; di < depths.length; di++) {
      const d = depths[di];
      // Never abort the very first iteration so we always have a valid result.
      const savedDeadline = searchDeadline;
      if (di === 0) searchDeadline = 0;
      const res = searchRoot(s, moves, pool, d, me, h1, h2);
      searchDeadline = savedDeadline;
      if (!res) break;
      result = res;
      // Promote the current best move to the front of root moves for the next depth.
      if (di + 1 < depths.length && res.bestMoves.length > 0) {
        const pvIdx = moves.indexOf(res.bestMoves[0]);
        if (pvIdx > 0) {
          const pv = moves[pvIdx];
          for (let j = pvIdx; j > 0; j--) moves[j] = moves[j - 1];
          moves[0] = pv;
        }
      }
      if (Math.abs(res.bestVal) >= WIN / 2) break; // forced win/loss found
      if (searchDeadline && performance.now() >= searchDeadline) break;
    }

    searchDeadline = 0;
    searchAborted = false;

    const bestMoves = result ? result.bestMoves : [moves[0]];
    const bestVal = result ? result.bestVal : evaluate(s, pool, me);
    const chosen = bestMoves[Math.floor(rng() * bestMoves.length)];
    delete chosen._k;

    const resign = Boolean(opts.allowResign) && shouldResign(state, bestVal, {
      pool,
      resignThreshold: opts.resignThreshold,
      badTurns: opts.badTurns,
      minBadTurns: opts.minBadTurns,
    });
    return { move: chosen, score: bestVal, resign };
  }

  function chooseMove(state, opts = {}) {
    const res = chooseMoveDetailed(state, opts);
    if (res.resign) return { type: 'resign' };
    return res.move;
  }

  const BanqiAI = {
    chooseMove, chooseMoveDetailed, shouldResign, evaluate, computePool,
    VALUES, RESIGN_THRESHOLD,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = BanqiAI;
  global.BanqiAI = BanqiAI;
})(typeof window !== 'undefined' ? window : globalThis);
