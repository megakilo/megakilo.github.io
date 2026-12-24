(() => {
  "use strict";

  // =========================================================================
  // Calc 24 canonical flat SSA solver (ported from meta24 / calc24_interactive)
  // =========================================================================
  const TARGET = 24.0;
  const EPS = 1e-9;
  const DIV_ZERO_EPS = 1e-12;

  const Op = Object.freeze({
    ADD: 0,
    SUB: 1,
    MUL: 2,
    DIV: 3,
  });

  const OP_VARIANTS = [
    [Op.ADD, false], // a + b
    [Op.SUB, false], // a - b
    [Op.SUB, true],  // b - a
    [Op.MUL, false], // a * b
    [Op.DIV, false], // a / b
    [Op.DIV, true],  // b / a
  ];

  /**
   * Generate all canonical flat SSA programs for n inputs.
   * Slots [0 .. n-1] hold the input numbers, slot (n + s) holds the result
   * of step s (0 <= s < n - 1), and slot (2*n - 2) holds the final value.
   * Independent merges such as (0,1)+(2,3) and (2,3)+(0,1) are emitted once.
   */
  function generatePrograms(n) {
    if (n < 2) return [];

    const programs = [];
    const cur = [];

    function build(slots, minLeaf, step, prevSlot, prevMinLeaf) {
      const active = slots.length;
      if (active === 1) {
        programs.push(cur.slice());
        return;
      }

      const resultSlot = n + step;
      for (let i = 0; i < active; i++) {
        for (let j = i + 1; j < active; j++) {
          const mergedMin = minLeaf[i] < minLeaf[j] ? minLeaf[i] : minLeaf[j];
          if (
            step > 0 &&
            slots[i] !== prevSlot &&
            slots[j] !== prevSlot &&
            mergedMin < prevMinLeaf
          ) {
            continue;
          }

          const nextSlots = [];
          const nextMin = [];
          for (let k = 0; k < active; k++) {
            if (k !== i && k !== j) {
              nextSlots.push(slots[k]);
              nextMin.push(minLeaf[k]);
            }
          }
          nextSlots.push(resultSlot);
          nextMin.push(mergedMin);

          const a = slots[i];
          const b = slots[j];
          for (const [op, swap] of OP_VARIANTS) {
            cur.push(swap ? { lhs: b, rhs: a, op } : { lhs: a, rhs: b, op });
            build(nextSlots, nextMin, step + 1, resultSlot, mergedMin);
            cur.pop();
          }
        }
      }
    }

    const init = Array.from({ length: n }, (_, i) => i);
    build(init, init, 0, -1, 0);
    return programs;
  }

  /**
   * Evaluate a flat SSA program; reject non-positive subtractions (a - b <= 0)
   * and division by zero.
   */
  function evalProgram(program, nums) {
    const n = nums.length;
    const v = new Float64Array(2 * n - 1);
    for (let i = 0; i < n; i++) v[i] = nums[i];

    for (let s = 0; s < program.length; s++) {
      const { lhs, rhs, op } = program[s];
      const x = v[lhs];
      const y = v[rhs];
      if (op === Op.ADD) {
        v[n + s] = x + y;
      } else if (op === Op.SUB) {
        const diff = x - y;
        if (diff <= DIV_ZERO_EPS) return null;
        v[n + s] = diff;
      } else if (op === Op.MUL) {
        v[n + s] = x * y;
      } else {
        if (Math.abs(y) < DIV_ZERO_EPS) return null;
        v[n + s] = x / y;
      }
    }
    return v[2 * n - 2];
  }

  /**
   * Reconstruct an infix string with minimal parentheses
   * (precedence: 1 = add/sub, 2 = mul/div, 3 = atom).
   */
  function formatProgram(program, nums) {
    const parts = nums.map((x) => ({ text: String(x), prec: 3 }));
    const wrap = (text, parens) => (parens ? `(${text})` : text);

    for (let s = 0; s < program.length; s++) {
      const { lhs, rhs, op } = program[s];
      const L = parts[lhs];
      const R = parts[rhs];
      if (op === Op.ADD) {
        parts.push({ text: `${L.text} + ${R.text}`, prec: 1 });
      } else if (op === Op.SUB) {
        parts.push({ text: `${L.text} - ${wrap(R.text, R.prec <= 1)}`, prec: 1 });
      } else if (op === Op.MUL) {
        parts.push({
          text: `${wrap(L.text, L.prec < 2)} * ${wrap(R.text, R.prec < 2)}`,
          prec: 2,
        });
      } else {
        parts.push({
          text: `${wrap(L.text, L.prec < 2)} / ${wrap(R.text, R.prec <= 2)}`,
          prec: 2,
        });
      }
    }
    return parts[parts.length - 1].text;
  }

  class Calc24 {
    constructor(n) {
      this._n = n;
      this._programs = generatePrograms(n);
    }

    calcAll(nums, target = TARGET) {
      if (nums.length !== this._n) {
        throw new Error(`Expected ${this._n} numbers, got ${nums.length}`);
      }
      if (this._n === 0) return [];
      if (this._n === 1) {
        return Math.abs(nums[0] - target) < EPS ? [String(nums[0])] : [];
      }

      const results = [];
      const seen = new Set();
      for (let i = 0; i < this._programs.length; i++) {
        const program = this._programs[i];
        const val = evalProgram(program, nums);
        if (val !== null && Math.abs(val - target) < EPS) {
          const expr = formatProgram(program, nums);
          if (!seen.has(expr)) {
            seen.add(expr);
            results.push(expr);
          }
        }
      }
      return results;
    }
  }

  // Expose solver for Node/console verification when run outside a DOM.
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { Calc24, generatePrograms, evalProgram, formatProgram };
  }
  if (typeof document === "undefined") {
    return;
  }

  // =========================================================================
  // Touch-friendly UI controller
  // =========================================================================
  const SIZE = 4;
  const solver = new Calc24(SIZE);

  const state = {
    slots: Array(SIZE).fill(null),
    activeSlot: 0,
    buffer: "",
    justSolved: false,
    solvedNums: null,
    solutions: [],
    status: "Tap cards (1-13), keypad (0-9), or type numbers.",
  };

  const slotsEl = document.getElementById("slots");
  const boardsEl = document.getElementById("boards");
  const keypadPanelEl = document.getElementById("keypadPanel");
  const toggleKeypadBtn = document.getElementById("toggleKeypadBtn");
  const cardsGrid = document.getElementById("cardsGrid");
  const keypadGrid = document.getElementById("keypadGrid");
  const solStatusEl = document.getElementById("solStatus");
  const statusHintEl = document.getElementById("statusHint");
  const solListEl = document.getElementById("solList");

  function setKeypadVisible(visible) {
    keypadPanelEl.hidden = !visible;
    boardsEl.classList.toggle("keypad-hidden", !visible);
    toggleKeypadBtn.setAttribute("aria-expanded", String(visible));
    toggleKeypadBtn.innerHTML = visible
      ? "&#9662; Hide Keypad"
      : "&#9656; Any-Number Keypad";
  }

  toggleKeypadBtn.addEventListener("click", () => {
    setKeypadVisible(keypadPanelEl.hidden);
  });

  function buildKeyboards() {
    for (let v = 1; v <= 13; v++) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "key card";
      btn.textContent = String(v);
      btn.addEventListener("click", () => enterCard(v));
      cardsGrid.appendChild(btn);
    }

    const keypadItems = [
      ["7", "7"], ["8", "8"], ["9", "9"],
      ["4", "4"], ["5", "5"], ["6", "6"],
      ["1", "1"], ["2", "2"], ["3", "3"],
      ["0", "0"], [".", "."], ["Next", "NEXT"],
    ];
    for (const [label, tok] of keypadItems) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = tok === "NEXT" ? "key next" : "key";
      btn.textContent = label;
      btn.addEventListener("click", () => {
        if (tok === "NEXT") nextOrSolve();
        else pressChar(tok);
      });
      keypadGrid.appendChild(btn);
    }

    document.querySelectorAll("[data-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const act = btn.dataset.action;
        if (act === "bksp") backspace();
        else if (act === "clear") clearAll();
        else if (act === "rand") randomize();
        else if (act === "solve") solve();
      });
    });
  }

  function nextEmptySlot(start) {
    for (let off = 1; off <= SIZE; off++) {
      const idx = (start + off) % SIZE;
      if (state.slots[idx] === null) return idx;
    }
    return Math.min(start + 1, SIZE - 1);
  }

  function startFreshIfSolved() {
    if (state.justSolved) {
      state.slots = Array(SIZE).fill(null);
      state.activeSlot = 0;
      state.buffer = "";
      state.justSolved = false;
    }
  }

  function parseToken(str) {
    if (!str || str === ".") return null;
    const num = Number(str);
    if (!Number.isFinite(num)) return null;
    return Number.isInteger(num) && !str.includes(".") ? parseInt(str, 10) : num;
  }

  function selectSlot(idx) {
    if (state.buffer) commitBuffer(false);
    state.activeSlot = idx;
    state.justSolved = false;
    state.status = `Editing slot ${idx + 1}. Tap a card or type a number.`;
    render();
  }

  function enterCard(val) {
    startFreshIfSolved();
    state.buffer = "";
    state.slots[state.activeSlot] = val;
    state.status = `Set slot ${state.activeSlot + 1} = ${val}.`;
    if (state.slots.every((v) => v !== null)) {
      solve();
    } else {
      state.activeSlot = nextEmptySlot(state.activeSlot);
      render();
    }
  }

  function pressChar(ch) {
    startFreshIfSolved();
    if (ch === "." && state.buffer.includes(".")) return;
    if (state.buffer.length >= 8) return;
    state.buffer += ch;
    state.slots[state.activeSlot] = null;
    state.status = `Typing slot ${state.activeSlot + 1}: ${state.buffer} (tap Next or press Space/Enter)`;
    render();
  }

  function commitBuffer(autoSolve = true) {
    if (!state.buffer) return false;
    const val = parseToken(state.buffer);
    if (val === null) {
      state.status = `Invalid number: "${state.buffer}"`;
      state.buffer = "";
      render();
      return false;
    }
    state.slots[state.activeSlot] = val;
    state.buffer = "";
    state.status = `Set slot ${state.activeSlot + 1} = ${val}.`;
    if (state.slots.every((v) => v !== null)) {
      if (autoSolve) solve();
      else render();
    } else {
      state.activeSlot = nextEmptySlot(state.activeSlot);
      render();
    }
    return true;
  }

  function nextOrSolve() {
    if (state.buffer) {
      commitBuffer(true);
    } else if (state.slots.every((v) => v !== null)) {
      solve();
    } else {
      state.activeSlot = (state.activeSlot + 1) % SIZE;
      state.status = `Moved to slot ${state.activeSlot + 1}.`;
      render();
    }
  }

  function backspace() {
    if (state.buffer) {
      state.buffer = state.buffer.slice(0, -1);
      state.status = state.buffer
        ? `Typing slot ${state.activeSlot + 1}: ${state.buffer}`
        : "Cleared buffer.";
      render();
      return;
    }
    state.justSolved = false;
    if (state.slots[state.activeSlot] !== null) {
      state.slots[state.activeSlot] = null;
      state.status = `Cleared slot ${state.activeSlot + 1}.`;
    } else {
      for (let i = state.activeSlot - 1; i >= 0; i--) {
        if (state.slots[i] !== null) {
          state.activeSlot = i;
          state.slots[i] = null;
          state.status = `Cleared slot ${i + 1}.`;
          render();
          return;
        }
      }
      for (let i = SIZE - 1; i >= 0; i--) {
        if (state.slots[i] !== null) {
          state.activeSlot = i;
          state.slots[i] = null;
          state.status = `Cleared slot ${i + 1}.`;
          render();
          return;
        }
      }
    }
    render();
  }

  function clearAll() {
    state.slots = Array(SIZE).fill(null);
    state.activeSlot = 0;
    state.buffer = "";
    state.justSolved = false;
    state.solvedNums = null;
    state.solutions = [];
    state.status = "Cleared. Tap cards (1-13), keypad (0-9), or type numbers.";
    render();
  }

  function randomize() {
    state.buffer = "";
    state.slots = Array.from({ length: SIZE }, () => Math.floor(Math.random() * 13) + 1);
    state.activeSlot = SIZE - 1;
    solve();
  }

  function solve() {
    if (state.buffer && !commitBuffer(false)) return;
    if (state.slots.some((v) => v === null)) {
      const missing = state.slots.filter((v) => v === null).length;
      state.status = `Need ${missing} more number(s) before solving.`;
      render();
      return;
    }

    const nums = [...state.slots];
    const solutions = solver.calcAll(nums);
    state.solvedNums = nums;
    state.solutions = solutions;
    state.justSolved = true;
    state.status = solutions.length
      ? `Found ${solutions.length} solution(s). Tap any card or digit for a new hand.`
      : "No solution found. Tap any card or digit for a new hand.";
    render();
  }

  function render() {
    slotsEl.innerHTML = "";
    for (let i = 0; i < SIZE; i++) {
      const btn = document.createElement("button");
      btn.type = "button";
      const isActive = i === state.activeSlot && (!state.justSolved || state.buffer !== "");
      const hasVal = state.slots[i] !== null;
      btn.className = "slot" + (isActive ? " active" : hasVal ? " filled" : "");

      const lbl = document.createElement("span");
      lbl.className = "slot-idx";
      lbl.textContent = `Slot ${i + 1}`;
      btn.appendChild(lbl);

      const val = document.createElement("span");
      if (i === state.activeSlot && state.buffer) {
        val.textContent = state.buffer + "_";
      } else if (hasVal) {
        val.textContent = String(state.slots[i]);
      } else {
        val.textContent = isActive ? "_" : "\u00a0";
      }
      btn.appendChild(val);
      btn.addEventListener("click", () => selectSlot(i));
      slotsEl.appendChild(btn);
    }

    statusHintEl.textContent = state.status;
    solListEl.innerHTML = "";

    if (state.solvedNums === null) {
      solStatusEl.className = "sol-status idle";
      solStatusEl.textContent = "Waiting for 4 numbers...";
    } else if (state.solutions.length === 0) {
      solStatusEl.className = "sol-status none";
      solStatusEl.textContent = `[${state.solvedNums.join(", ")}] \u2192 No Solution`;
    } else {
      solStatusEl.className = "sol-status ok";
      solStatusEl.textContent = `[${state.solvedNums.join(", ")}] \u2192 ${state.solutions.length} solution(s)`;
      state.solutions.forEach((expr, idx) => {
        const li = document.createElement("li");
        li.className = "sol-item";
        const numSpan = document.createElement("span");
        numSpan.className = "sol-num";
        numSpan.textContent = `${idx + 1}.`;
        const exprSpan = document.createElement("span");
        exprSpan.textContent = expr;
        li.appendChild(numSpan);
        li.appendChild(exprSpan);
        solListEl.appendChild(li);
      });
    }
  }

  document.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key >= "0" && e.key <= "9") {
      e.preventDefault();
      pressChar(e.key);
    } else if (e.key === ".") {
      e.preventDefault();
      pressChar(".");
    } else if (e.key === " " || e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      nextOrSolve();
    } else if (e.key === "Backspace") {
      e.preventDefault();
      backspace();
    } else if (e.key === "Escape" || e.key === "c" || e.key === "C") {
      e.preventDefault();
      clearAll();
    } else if (e.key === "r" || e.key === "R") {
      e.preventDefault();
      randomize();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      selectSlot((state.activeSlot - 1 + SIZE) % SIZE);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      selectSlot((state.activeSlot + 1) % SIZE);
    }
  });

  buildKeyboards();
  render();
})();
