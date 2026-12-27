'use strict';

(() => {
  const B = Banqi;
  const boardEl = document.getElementById('board');
  const statusEl = document.getElementById('status');
  const subStatusEl = document.getElementById('sub-status');
  const modeBadgeEl = document.getElementById('mode-badge');
  const trayTop = document.getElementById('tray-top');
  const trayBottom = document.getElementById('tray-bottom');
  const newGameBtn = document.getElementById('new-game-btn');
  const modeBtn = document.getElementById('mode-btn');
  const modePicker = document.getElementById('mode-picker');
  const modeCancelBtn = document.getElementById('mode-cancel-btn');
  const aiFirstToggle = document.getElementById('ai-first-toggle');
  const aiResignToggle = document.getElementById('ai-resign-toggle');

  const AI_DELAY_MS = 400;
  const HARD_TIME_LIMIT_MS = 1500;
  const DRAW_WARN_THRESHOLD = 20;

  let state = null;
  let mode = 'pvp';      // 'pvp' | 'ai'
  let aiDepth = 2;
  let aiPlayer = 1;      // 1 = human moves first, 0 = computer moves first
  let aiMovesFirstPref = false;
  let allowAIResign = true;
  let modeChosen = false;
  let aiBadTurns = 0;
  let aiThinking = false;
  let aiTimer = null;
  let aiWorker = null;
  let workerUnavailable = false;
  let aiRequestId = 0;
  let selected = null;   // index of the selected face-up piece
  let legalMoves = [];
  let lastMove = null;
  let lastActionText = '';
  let animateLastMove = false;

  try {
    const savedResign = localStorage.getItem('banqi-ai-resign');
    if (savedResign !== null) allowAIResign = savedResign === 'true';
    const savedFirst = localStorage.getItem('banqi-ai-first');
    if (savedFirst !== null) aiMovesFirstPref = savedFirst === 'true';
  } catch (_) {}
  if (aiResignToggle) {
    aiResignToggle.checked = allowAIResign;
    aiResignToggle.addEventListener('change', () => {
      allowAIResign = aiResignToggle.checked;
      try { localStorage.setItem('banqi-ai-resign', String(allowAIResign)); } catch (_) {}
    });
  }
  if (aiFirstToggle) {
    aiFirstToggle.checked = aiMovesFirstPref;
    aiFirstToggle.addEventListener('change', () => {
      aiMovesFirstPref = aiFirstToggle.checked;
      try { localStorage.setItem('banqi-ai-first', String(aiMovesFirstPref)); } catch (_) {}
    });
  }

  // The engine board is 4 rows x 8 cols; display it vertically (8 rows x 4
  // cols) by transposing: display cell d -> engine cell i.
  const cells = [];
  for (let d = 0; d < B.CELLS; d++) {
    const i = (d % B.ROWS) * B.COLS + ((d / B.ROWS) | 0);
    const div = document.createElement('div');
    div.className = 'cell';
    div.addEventListener('click', () => onCellClick(i));
    boardEl.appendChild(div);
    cells[i] = div;
  }

  function playerName(idx) {
    if (mode === 'ai') return idx === aiPlayer ? 'Computer' : 'You';
    return `Player ${idx + 1}`;
  }

  function colorLabel(idx) {
    const c = state.colors[idx];
    return c ? ` (${B.COLOR_NAMES[c]})` : '';
  }

  function pieceTitle(color, rank) {
    return `${B.COLOR_NAMES[color]} ${B.RANK_NAMES[rank]} (Rank ${rank + 1})`;
  }

  function pieceShort(color, rank) {
    return `${B.COLOR_NAMES[color]} ${B.RANK_NAMES[rank]} ${B.PIECE_CHARS[color][rank]}`;
  }

  function updateModeBadge() {
    if (!modeBadgeEl || !modeChosen) return;
    modeBadgeEl.classList.remove('hidden');
    if (mode === 'pvp') {
      modeBadgeEl.textContent = 'Two Players';
    } else {
      const diff = aiDepth >= 5 ? 'Hard' : 'Normal';
      const order = aiPlayer === 0 ? 'Computer first' : 'You first';
      modeBadgeEl.textContent = `vs Computer · ${diff} · ${order}`;
    }
  }

  function statusText() {
    if (state.result) {
      if (state.result.winner === null) return `Draw — ${state.result.reason}.`;
      const w = state.result.winner;
      const verb = playerName(w) === 'You' ? 'win' : 'wins';
      if (state.result.reason === 'resigned') {
        return `${playerName(w)}${colorLabel(w)} ${verb} — ${playerName(1 - w)} resigned!`;
      }
      return `${playerName(w)}${colorLabel(w)} ${verb} — opponent has ${state.result.reason}!`;
    }
    if (mode === 'ai' && state.turn === aiPlayer) return 'Computer is thinking…';
    if (state.colors[0] === null) {
      return `${playerName(state.turn)}: flip any piece — its color becomes yours`;
    }
    return `${playerName(state.turn)}${colorLabel(state.turn)} to move`;
  }

  function renderSubStatus() {
    if (!subStatusEl) return;
    subStatusEl.innerHTML = '';
    const parts = [];
    if (lastActionText) {
      const span = document.createElement('span');
      span.textContent = lastActionText;
      parts.push(span);
    }
    if (!state.result && state.quietPlies >= DRAW_WARN_THRESHOLD) {
      if (parts.length) parts.push(document.createTextNode(' · '));
      const warn = document.createElement('span');
      if (state.quietPlies >= B.QUIET_PLY_LIMIT - 10) warn.className = 'draw-warn';
      warn.textContent = `${state.quietPlies}/${B.QUIET_PLY_LIMIT} moves to draw`;
      parts.push(warn);
    }
    for (const node of parts) subStatusEl.appendChild(node);
  }

  function render() {
    const movesByTarget = new Map();
    if (selected !== null) {
      for (const m of legalMoves) {
        if (m.type !== 'flip' && m.from === selected) movesByTarget.set(m.to, m);
      }
    }
    const humansTurn = !(mode === 'ai' && state.turn === aiPlayer);
    const myColor = state.colors[state.turn];
    for (let i = 0; i < B.CELLS; i++) {
      const el = cells[i];
      const p = state.board[i];
      el.className = 'cell';
      el.innerHTML = '';
      if (p) {
        const d = document.createElement('div');
        if (p.faceUp) {
          d.className = `piece faceup ${p.color}`;
          d.textContent = B.PIECE_CHARS[p.color][p.rank];
          d.title = pieceTitle(p.color, p.rank);
        } else {
          d.className = 'piece facedown';
          d.title = 'Face-down piece';
        }
        if (animateLastMove && lastMove) {
          if (lastMove.type === 'flip' && lastMove.index === i) {
            d.classList.add('just-flipped');
          } else if ((lastMove.type === 'move' || lastMove.type === 'capture') && lastMove.to === i) {
            d.classList.add('just-moved');
          }
        }
        el.appendChild(d);
      }
      if (lastMove && lastMove.type !== 'resign') {
        if (lastMove.type === 'flip' && lastMove.index === i) {
          el.classList.add('last-to');
        } else if (lastMove.from === i) {
          el.classList.add('last-from');
        } else if (lastMove.to === i) {
          el.classList.add('last-to');
        }
      }
      if (i === selected) el.classList.add('sel');
      const tm = movesByTarget.get(i);
      if (tm) el.classList.add(tm.type === 'capture' ? 'capture-target' : 'target');
      if (!state.result && humansTurn
        && (tm || (p && (!p.faceUp || p.color === myColor)))) {
        el.classList.add('clickable');
      }
    }
    animateLastMove = false;
    statusEl.textContent =
      selected !== null && B.isChaseBlocked(state, selected)
        ? `Anti-chase rule: this piece attacked ${B.CHASE_LIMIT} times in a row — play a different piece (capturing with it is still allowed)`
        : statusText();
    renderSubStatus();

    // Put computer's (or Player 2's) captured pieces at top, human's (or Player 1's) at bottom.
    let topColor = 'b', bottomColor = 'r';
    if (state.colors[0] !== null) {
      if (mode === 'ai') {
        topColor = state.colors[aiPlayer];
        bottomColor = state.colors[1 - aiPlayer];
      } else {
        topColor = state.colors[1];
        bottomColor = state.colors[0];
      }
    }
    fillTray(trayTop, topColor);
    fillTray(trayBottom, bottomColor);
  }

  function ownerSuffix(color) {
    if (state.colors[0] === null) return '';
    const idx = state.colors[0] === color ? 0 : 1;
    return ` (${playerName(idx)})`;
  }

  function fillTray(el, color) {
    el.innerHTML = '';
    const list = state.captured[color];
    if (!list.length) return;
    const label = document.createElement('span');
    label.className = 'tray-label';
    label.textContent = `Captured ${B.COLOR_NAMES[color]}${ownerSuffix(color)}:`;
    el.appendChild(label);
    const sorted = list.slice().sort((a, b) => b - a);
    for (const rank of sorted) {
      const m = document.createElement('span');
      m.className = `mini ${color}`;
      m.textContent = B.PIECE_CHARS[color][rank];
      m.title = pieceTitle(color, rank);
      el.appendChild(m);
    }
  }

  function onCellClick(i) {
    if (!state || state.result || aiThinking) return;
    if (mode === 'ai' && state.turn === aiPlayer) return;
    const p = state.board[i];
    if (p && !p.faceUp) { doMove({ type: 'flip', index: i }); return; }
    if (selected !== null) {
      const m = legalMoves.find(m => m.type !== 'flip' && m.from === selected && m.to === i);
      if (m) { doMove(m); return; }
    }
    const myColor = state.colors[state.turn];
    selected = (p && p.faceUp && p.color === myColor && i !== selected) ? i : null;
    render();
  }

  function describeMove(mover, m, attacker, defender) {
    const who = playerName(mover);
    if (m.type === 'resign') return `${who} resigned`;
    if (m.type === 'flip') return `${who} flipped ${pieceShort(attacker.color, attacker.rank)}`;
    if (m.type === 'capture') {
      return `${who} captured ${pieceShort(defender.color, defender.rank)} with ${B.RANK_NAMES[attacker.rank]}`;
    }
    return `${who} moved ${pieceShort(attacker.color, attacker.rank)}`;
  }

  function doMove(m) {
    const mover = state.turn;
    const attacker = m.type === 'flip' ? state.board[m.index] : (m.type === 'resign' ? null : state.board[m.from]);
    const defender = m.type === 'capture' ? state.board[m.to] : null;
    B.applyMove(state, m);
    lastMove = m;
    lastActionText = describeMove(mover, m, attacker, defender);
    animateLastMove = true;
    selected = null;
    legalMoves = B.getLegalMoves(state);
    render();
    maybeAITurn();
  }

  function applyAIResult(expectedState, reqId, res) {
    if (state !== expectedState || reqId !== aiRequestId) return;
    aiThinking = false;
    if (res.score <= -BanqiAI.RESIGN_THRESHOLD) aiBadTurns++;
    else aiBadTurns = 0;
    if (res.resign) {
      doMove({ type: 'resign' });
    } else if (res.move) {
      doMove(res.move);
    }
  }

  function cancelAI() {
    clearTimeout(aiTimer);
    aiTimer = null;
    aiRequestId++;
    if (aiThinking && aiWorker) {
      aiWorker.terminate();
      aiWorker = null;
    }
    aiThinking = false;
  }

  function ensureWorker() {
    if (workerUnavailable || typeof Worker === 'undefined') return null;
    if (!aiWorker) {
      try {
        aiWorker = new Worker('ai-worker.js');
      } catch (_) {
        workerUnavailable = true;
        return null;
      }
    }
    return aiWorker;
  }

  function runAISync(expectedState, reqId, opts) {
    aiTimer = setTimeout(() => {
      if (state !== expectedState || reqId !== aiRequestId) return;
      const res = BanqiAI.chooseMoveDetailed(state, opts);
      applyAIResult(expectedState, reqId, res);
    }, AI_DELAY_MS);
  }

  function maybeAITurn() {
    if (mode !== 'ai' || state.result || state.turn !== aiPlayer) return;
    aiThinking = true;
    const s = state;
    const reqId = ++aiRequestId;
    const opts = {
      depth: aiDepth,
      timeLimitMs: aiDepth >= 5 ? HARD_TIME_LIMIT_MS : 0,
      allowResign: allowAIResign,
      badTurns: aiBadTurns + 1,
      minBadTurns: 2,
    };

    const worker = ensureWorker();
    if (!worker) {
      runAISync(s, reqId, opts);
      return;
    }

    const startedAt = performance.now();
    worker.onmessage = (e) => {
      if (e.data.id !== reqId || state !== s) return;
      if (e.data.error) {
        workerUnavailable = true;
        runAISync(s, reqId, opts);
        return;
      }
      const remaining = Math.max(0, AI_DELAY_MS - (performance.now() - startedAt));
      if (remaining > 0) {
        aiTimer = setTimeout(() => applyAIResult(s, reqId, e.data.res), remaining);
      } else {
        applyAIResult(s, reqId, e.data.res);
      }
    };
    worker.onerror = () => {
      // Fallback cleanly (e.g. if opened over file:// where workers may be blocked).
      workerUnavailable = true;
      if (aiWorker) { aiWorker.terminate(); aiWorker = null; }
      if (state === s && reqId === aiRequestId) {
        runAISync(s, reqId, opts);
      }
    };
    worker.postMessage({ id: reqId, state: s, opts });
  }

  function newGame() {
    cancelAI();
    aiBadTurns = 0;
    aiPlayer = aiMovesFirstPref ? 0 : 1;
    state = B.createGame();
    selected = null;
    lastMove = null;
    lastActionText = '';
    animateLastMove = false;
    legalMoves = B.getLegalMoves(state);
    updateModeBadge();
    render();
    if (modeChosen) maybeAITurn();
  }

  function openModePicker() {
    if (modeCancelBtn) modeCancelBtn.classList.toggle('hidden', !modeChosen);
    modePicker.classList.remove('hidden');
  }

  function closeModePicker() {
    if (!modeChosen) return;
    modePicker.classList.add('hidden');
  }

  newGameBtn.addEventListener('click', newGame);
  modeBtn.addEventListener('click', openModePicker);
  if (modeCancelBtn) modeCancelBtn.addEventListener('click', closeModePicker);
  modePicker.addEventListener('click', (e) => {
    if (e.target === modePicker) closeModePicker();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modePicker.classList.contains('hidden')) {
      closeModePicker();
    }
  });
  for (const btn of modePicker.querySelectorAll('button[data-mode]')) {
    btn.addEventListener('click', () => {
      const m = btn.dataset.mode;
      mode = m === 'pvp' ? 'pvp' : 'ai';
      aiDepth = m === 'ai-hard' ? 5 : 2;
      modeChosen = true;
      modePicker.classList.add('hidden');
      newGame();
    });
  }

  newGame();
})();
