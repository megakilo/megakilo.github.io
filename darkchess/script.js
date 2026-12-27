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
  const pieceStyleBtn = document.getElementById('piece-style-btn');
  const modePicker = document.getElementById('mode-picker');
  const modeCancelBtn = document.getElementById('mode-cancel-btn');
  const aiFirstToggle = document.getElementById('ai-first-toggle');
  const aiResignToggle = document.getElementById('ai-resign-toggle');
  const ruleGlyphs = Array.from(document.querySelectorAll('.rule-glyph[data-rank]'));

  const AI_DELAY_MS = 400;
  const HARD_TIME_LIMIT_MS = 1500;
  const DRAW_WARN_THRESHOLD = 20;

  // Monochrome inline SVG icons indexed by rank (0=Soldier .. 6=General) for symbol mode.
  const PIECE_SVGS = [
    // 0: Soldier (Pawn)
    '<svg class="piece-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="6.8" r="3.1"/><rect x="8.5" y="10.4" width="7" height="1.9" rx="0.9"/><path d="M9.5 12.6L8 17.5h8l-1.5-4.9z M6.2 18.2h11.6a1.2 1.2 0 0 1 1.2 1.2v1.1H5v-1.1a1.2 1.2 0 0 1 1.2-1.2z"/></svg>',
    // 1: Cannon (Artillery)
    '<svg class="piece-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5.2 12.3l11.6-6.2a1.1 1.1 0 0 1 1.5.5l1.1 2a1.1 1.1 0 0 1-.5 1.5L9.2 15.6z"/><circle cx="20.4" cy="5.6" r="1.4"/><path d="M4.5 15.2l3.8-1.4 1.2 2.2-4.6 2.6a1 1 0 0 1-1.4-.4l-.2-.4a1.6 1.6 0 0 1 1.2-2.6z"/><path fill-rule="evenodd" d="M12.2 12a4.4 4.4 0 1 0 0 8.8 4.4 4.4 0 0 0 0-8.8zm0 2.1a2.3 2.3 0 1 1 0 4.6 2.3 2.3 0 0 1 0-4.6z"/><circle cx="12.2" cy="16.4" r="1.1"/></svg>',
    // 2: Horse (Knight)
    '<svg class="piece-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18 19.5H6v-1.2a1.2 1.2 0 0 1 1.2-1.2h9.6a1.2 1.2 0 0 1 1.2 1.2v1.2z M8 16.5c.3-2.8 1.9-4.5 3.4-5.7-.9.1-1.9.6-2.9 1.3-.6.4-1.4.2-1.8-.4l-.7-1.1c-.4-.6-.2-1.4.4-1.8l3.7-2.7L10 4.2a.8.8 0 0 1 1.3-.6l1.7 1.2c2.9.6 4.7 3.1 4.7 6.5 0 2-.5 3.8-1.2 5.2H8z"/></svg>',
    // 3: Chariot (Rook)
    '<svg class="piece-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6.5 4.5h2.5v2.2h1.8V4.5h2.4v2.2H15V4.5h2.5v4.8l-1.7 1.5v5.7h1.2a1.2 1.2 0 0 1 1.2 1.2v1.8H5.8v-1.8a1.2 1.2 0 0 1 1.2-1.2h1.2v-5.7L6.5 9.3V4.5z"/></svg>',
    // 4: Elephant
    '<svg class="piece-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M4.6 13.5c-.6-.6-.8-1.5-.6-2.4.5-2.6 2.8-4.6 5.9-4.6h3.2c2.4 0 4.3 1.6 4.8 3.8l.8 3.3c.2.8.6 1.2 1.2 1.2.4 0 .7-.3.7-.7 0-.3-.1-.5-.3-.7l1.2-1c.6.5.9 1.2.9 2 0 1.4-1.1 2.4-2.6 2.4-1.6 0-2.6-1-3-2.8l-.4-1.6c-.4.7-1 1.2-1.8 1.5V19h-2.8v-3.4H8.6V19H5.8v-4.2c-.5-.3-.9-.7-1.2-1.3zm9.9-3.9a.9.9 0 1 0 0 1.8.9.9 0 0 0 0-1.8z"/></svg>',
    // 5: Advisor (Guard Shield)
    '<svg class="piece-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M12 3.6l7.2 2.8v5.2c0 4.6-3 7.8-7.2 9.2-4.2-1.4-7.2-4.6-7.2-9.2V6.4L12 3.6zm0 4.1l-1.1 2.8-2.8 1.1 2.8 1.1 1.1 2.8 1.1-2.8 2.8-1.1-2.8-1.1-1.1-2.8z"/></svg>',
    // 6: General (Crown)
    '<svg class="piece-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4.2 16.2L3 7.8l4.7 3.4L12 5.4l4.3 5.8L21 7.8l-1.2 8.4H4.2z M4.6 17.6h14.8v2.2H4.6z"/><circle cx="12" cy="4.2" r="1.2"/><circle cx="3" cy="6.6" r="1.1"/><circle cx="21" cy="6.6" r="1.1"/></svg>',
  ];

  let state = null;
  let mode = 'pvp';      // 'pvp' | 'ai'
  let pieceStyle = 'chars'; // 'chars' | 'symbols'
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
    const savedStyle = localStorage.getItem('banqi-piece-style');
    if (savedStyle === 'symbols' || savedStyle === 'chars') pieceStyle = savedStyle;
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
  const DISPLAY_COLS = B.ROWS; // 4
  const DISPLAY_ROWS = B.COLS; // 8
  const cells = [];
  const displayOrder = [];
  let focusedDisplayIdx = 0;
  let lastFocusedBeforeModal = null;

  function setBoardFocus(d) {
    if (d < 0 || d >= B.CELLS) return;
    const prevEl = displayOrder[focusedDisplayIdx];
    if (prevEl) prevEl.tabIndex = -1;
    focusedDisplayIdx = d;
    const nextEl = displayOrder[d];
    if (nextEl) {
      nextEl.tabIndex = 0;
      nextEl.focus();
    }
  }

  for (let d = 0; d < B.CELLS; d++) {
    const i = (d % B.ROWS) * B.COLS + ((d / B.ROWS) | 0);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cell';
    btn.tabIndex = d === 0 ? 0 : -1;
    btn.dataset.displayIndex = String(d);
    btn.addEventListener('click', () => {
      if (focusedDisplayIdx !== d) {
        if (displayOrder[focusedDisplayIdx]) displayOrder[focusedDisplayIdx].tabIndex = -1;
        focusedDisplayIdx = d;
        btn.tabIndex = 0;
      }
      onCellClick(i);
    });
    btn.addEventListener('keydown', (e) => {
      const dr = (d / DISPLAY_COLS) | 0;
      const dc = d % DISPLAY_COLS;
      if (e.key === 'ArrowRight') { e.preventDefault(); setBoardFocus(dr * DISPLAY_COLS + ((dc + 1) % DISPLAY_COLS)); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); setBoardFocus(dr * DISPLAY_COLS + ((dc + DISPLAY_COLS - 1) % DISPLAY_COLS)); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); setBoardFocus(((dr + 1) % DISPLAY_ROWS) * DISPLAY_COLS + dc); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setBoardFocus(((dr + DISPLAY_ROWS - 1) % DISPLAY_ROWS) * DISPLAY_COLS + dc); }
      else if (e.key === 'Home') { e.preventDefault(); setBoardFocus(dr * DISPLAY_COLS); }
      else if (e.key === 'End') { e.preventDefault(); setBoardFocus(dr * DISPLAY_COLS + DISPLAY_COLS - 1); }
    });
    boardEl.appendChild(btn);
    cells[i] = btn;
    displayOrder[d] = btn;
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
    if (pieceStyle === 'symbols') {
      return `${B.COLOR_NAMES[color]} ${B.RANK_NAMES[rank]}`;
    }
    return `${B.COLOR_NAMES[color]} ${B.RANK_NAMES[rank]} ${B.PIECE_CHARS[color][rank]}`;
  }

  function renderPieceGlyph(el, color, rank) {
    if (pieceStyle === 'symbols') {
      el.innerHTML = PIECE_SVGS[rank];
    } else {
      el.textContent = B.PIECE_CHARS[color][rank];
    }
  }

  function updatePieceStyleUI() {
    if (pieceStyleBtn) {
      pieceStyleBtn.textContent = pieceStyle === 'symbols' ? 'Style: Symbols' : 'Style: 漢字';
      pieceStyleBtn.setAttribute('aria-pressed', String(pieceStyle === 'symbols'));
    }
    for (const el of ruleGlyphs) {
      const rank = Number(el.dataset.rank);
      if (pieceStyle === 'symbols') {
        el.innerHTML = PIECE_SVGS[rank];
      } else {
        el.textContent = `${B.PIECE_CHARS.r[rank]}/${B.PIECE_CHARS.b[rank]}`;
      }
    }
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
          renderPieceGlyph(d, p.color, p.rank);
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
      if (i === selected) {
        el.classList.add('sel');
        el.setAttribute('aria-pressed', 'true');
      } else {
        el.removeAttribute('aria-pressed');
      }
      const tm = movesByTarget.get(i);
      if (tm) el.classList.add(tm.type === 'capture' ? 'capture-target' : 'target');
      if (!state.result && humansTurn
        && (tm || (p && (!p.faceUp || p.color === myColor)))) {
        el.classList.add('clickable');
      }

      const dIdx = Number(el.dataset.displayIndex);
      const dispRow = ((dIdx / DISPLAY_COLS) | 0) + 1;
      const dispCol = (dIdx % DISPLAY_COLS) + 1;
      let desc = `Row ${dispRow}, Column ${dispCol}: `;
      if (!p) desc += 'Empty';
      else if (!p.faceUp) desc += 'Face-down piece';
      else desc += pieceTitle(p.color, p.rank);
      if (i === selected) desc += ', selected';
      if (tm) desc += tm.type === 'capture' ? ', legal capture' : ', legal move';
      el.setAttribute('aria-label', desc);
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
      renderPieceGlyph(m, color, rank);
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

  function getModalFocusables() {
    return Array.from(
      modePicker.querySelectorAll('button:not(.hidden), input:not([disabled])')
    );
  }

  function openModePicker() {
    lastFocusedBeforeModal = document.activeElement;
    if (modeCancelBtn) modeCancelBtn.classList.toggle('hidden', !modeChosen);
    modePicker.classList.remove('hidden');
    const first = getModalFocusables()[0];
    if (first) first.focus();
  }

  function closeModePicker(restoreFocus = true) {
    if (!modeChosen) return;
    modePicker.classList.add('hidden');
    if (restoreFocus && lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === 'function') {
      lastFocusedBeforeModal.focus();
    }
  }

  newGameBtn.addEventListener('click', newGame);
  modeBtn.addEventListener('click', openModePicker);
  if (pieceStyleBtn) {
    pieceStyleBtn.addEventListener('click', () => {
      pieceStyle = pieceStyle === 'symbols' ? 'chars' : 'symbols';
      try { localStorage.setItem('banqi-piece-style', pieceStyle); } catch (_) {}
      updatePieceStyleUI();
      if (state) render();
    });
  }
  if (modeCancelBtn) modeCancelBtn.addEventListener('click', () => closeModePicker(true));
  modePicker.addEventListener('click', (e) => {
    if (e.target === modePicker) closeModePicker(true);
  });
  document.addEventListener('keydown', (e) => {
    const modalOpen = !modePicker.classList.contains('hidden');
    if (modalOpen) {
      if (e.key === 'Escape') {
        closeModePicker(true);
      } else if (e.key === 'Tab') {
        const focusables = getModalFocusables();
        if (focusables.length) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }
      return;
    }
    if (e.key === 'Escape' && selected !== null) {
      selected = null;
      render();
    }
  });
  for (const btn of modePicker.querySelectorAll('button[data-mode]')) {
    btn.addEventListener('click', () => {
      const m = btn.dataset.mode;
      mode = m === 'pvp' ? 'pvp' : 'ai';
      aiDepth = m === 'ai-hard' ? 5 : 2;
      modeChosen = true;
      modePicker.classList.add('hidden');
      updatePieceStyleUI();
  newGame();
      if (displayOrder[focusedDisplayIdx]) displayOrder[focusedDisplayIdx].focus();
    });
  }

  updatePieceStyleUI();
  newGame();
  const initialFocus = getModalFocusables()[0];
  if (initialFocus) initialFocus.focus();
})();
