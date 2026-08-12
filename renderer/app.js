'use strict';

/* ------------------------------------------------------------------ state */

let state = window.Store.blankState();
let icons = new Map();   // symbolId -> { id, set, file, label, url }

const $ = (sel) => document.querySelector(sel);
const uid = () => crypto.randomUUID();

const board = $('#board');
const boardEmpty = $('#board-empty');
const legendEl = $('#legend');
const presetsEl = $('#presets');

function save() { window.Store.save(state); }

const findChar = (id) => state.characters.find((c) => c.id === id);

/** Display name for a symbol: the legend note wins, else the filename. */
function symbolName(symbolId) {
  const entry = state.legend.find((l) => l.symbolId === symbolId && l.note.trim());
  if (entry) return entry.note.trim();
  return icons.get(symbolId)?.label ?? symbolId;
}

/* ------------------------------------------------------------------ icons */

function iconImg(symbolId, className) {
  const img = document.createElement('img');
  const icon = icons.get(symbolId);
  img.className = className;
  img.alt = '';
  img.draggable = false;
  if (icon) {
    img.src = icon.url;
    // The game-icons SVGs are black on transparent; invert to read on dark.
    if (icon.set === 'tabletop') img.classList.add('invert');
  } else {
    // File was removed from disk since it was added to the board.
    img.classList.add('missing');
    img.alt = '?';
  }
  return img;
}

/* ----------------------------------------------------------------- layout */

const LIMITS = window.Store.LIMITS;

/** The name width is remembered per column count, so toggling doesn't clobber it. */
const nameKey = () => (state.layout.columns === 2 ? 'two' : 'one');

/** Widest the side panel may get right now — the board keeps room for its header. */
const maxSideWidth = () =>
  Math.max(LIMITS.side.min, Math.min(LIMITS.side.max, window.innerWidth - 520));

function applyLayout() {
  const l = state.layout;
  document.body.style.setProperty('--side-w', `${l.sideWidth}px`);
  document.body.style.setProperty('--name-w', `${l.nameWidth[nameKey()]}px`);

  const btn = $('#toggle-columns');
  btn.textContent = l.columns === 2 ? '2 columns' : '1 column';
  btn.title = l.columns === 2
    ? 'Back to a single list'
    : 'Split the board into two columns';
}

/** Re-clamp a stored width that no longer fits, e.g. after the window shrank. */
function clampSideWidth() {
  const next = Math.min(maxSideWidth(), Math.max(LIMITS.side.min, state.layout.sideWidth));
  if (next === state.layout.sideWidth) return false;
  state.layout.sideWidth = next;
  return true;
}

/**
 * Shared horizontal drag for both resizers. Window-level listeners rather than
 * setPointerCapture: capture keys off a real pointerId, which the self-test's
 * synthetic events don't carry.
 */
function beginDrag(handle, onMove, onDone) {
  const move = (e) => onMove(e.clientX);
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    document.body.classList.remove('resizing');
    handle.classList.remove('dragging');
    onDone();
  };
  document.body.classList.add('resizing');
  handle.classList.add('dragging');
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

const splitter = $('#v-split');

splitter.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  beginDrag(splitter, (clientX) => {
    state.layout.sideWidth = Math.min(maxSideWidth(),
      Math.max(LIMITS.side.min, Math.round(window.innerWidth - clientX - 3)));
    applyLayout();
  }, save);
});

splitter.addEventListener('dblclick', () => {
  state.layout.sideWidth = Math.min(maxSideWidth(), LIMITS.side.default);
  applyLayout();
  save();
});

window.addEventListener('resize', () => {
  if (clampSideWidth()) { applyLayout(); save(); }
});

$('#toggle-columns').addEventListener('click', () => {
  state.layout.columns = state.layout.columns === 2 ? 1 : 2;
  applyLayout();
  renderBoard();
  save();
});

/* ------------------------------------------------------------ board render */

function chipEl(character, chip) {
  const el = document.createElement('div');
  el.className = 'chip';
  el.dataset.chipId = chip.id;
  el.draggable = !character.anchored;
  el.title = symbolName(chip.symbolId);

  const minus = document.createElement('button');
  minus.className = 'step';
  minus.dataset.act = 'dec';
  minus.textContent = '−';
  minus.disabled = chip.value <= 0;
  minus.title = 'Decrease';

  const value = document.createElement('span');
  value.className = 'chip-value' + (chip.value === 0 ? ' zero' : '');
  value.dataset.act = 'edit-value';
  value.tabIndex = 0;
  value.title = 'Click to type a number — 12 replaces, +5 adds, -3 subtracts';
  value.textContent = chip.value;

  const plus = document.createElement('button');
  plus.className = 'step';
  plus.dataset.act = 'inc';
  plus.textContent = '+';
  plus.title = 'Increase';

  const drop = document.createElement('button');
  drop.className = 'chip-drop';
  drop.dataset.act = 'drop-chip';
  drop.textContent = '×';
  drop.title = 'Remove this status';

  el.append(minus, iconImg(chip.symbolId, 'chip-icon'), value, plus, drop);
  return el;
}

/* ------------------------------------------------------------- chip values */

/** Refresh one chip's number in place — a full redraw would flicker every icon. */
function paintChipValue(chipNode, chip) {
  const valueNode = chipNode.querySelector('.chip-value');
  if (!valueNode) return;   // the row was redrawn out from under an edit
  valueNode.textContent = chip.value;
  valueNode.classList.toggle('zero', chip.value === 0);
  chipNode.querySelector('[data-act="dec"]').disabled = chip.value <= 0;
}

/**
 * Apply what was typed into a chip's edit box: a bare number replaces the value,
 * +N adds, -N subtracts. Anything else is ignored. Returns true if it changed.
 */
function applyValueEdit(chip, raw) {
  const m = raw.trim().match(/^([+-])?(\d+)$/);
  if (!m) return false;
  const n = Number(m[2]);
  const next = Math.max(0,
    m[1] === '+' ? chip.value + n
      : m[1] === '-' ? chip.value - n
        : n);
  if (next === chip.value) return false;
  chip.value = next;
  return true;
}

/** Turn a chip's number into a text box. Enter or blur commits, Escape cancels. */
function beginValueEdit(valueNode, chip) {
  const chipNode = valueNode.closest('.chip');
  const wasDraggable = chipNode.draggable;
  // An <input> inside a draggable element can't be text-selected in Chromium,
  // so an unanchored row would be uneditable without this.
  chipNode.draggable = false;

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'chip-value-input';
  input.inputMode = 'numeric';
  input.value = String(chip.value);
  input.title = '12 replaces · +5 adds · -3 subtracts';

  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    const changed = commit && applyValueEdit(chip, input.value);
    chipNode.draggable = wasDraggable;
    input.replaceWith(valueNode);
    paintChipValue(chipNode, chip);
    if (changed) save();
  };

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));

  valueNode.replaceWith(input);
  input.focus();
  input.select();
}

function rowEl(character, index, total) {
  const row = document.createElement('div');
  row.className = 'char-row' + (character.anchored ? '' : ' unanchored');
  row.dataset.charId = character.id;

  // Dedicated handle: dragging anywhere else in the row would fight with the
  // name field and with chip reordering.
  const grip = document.createElement('span');
  grip.className = 'row-grip';
  grip.draggable = true;
  grip.textContent = '⠿';
  grip.title = 'Drag to move this character up or down';
  row.append(grip);

  const init = document.createElement('input');
  init.type = 'text';
  init.inputMode = 'numeric';
  init.className = 'char-init';
  init.value = character.init === null ? '' : character.init;
  init.placeholder = '—';
  init.dataset.act = 'init';
  init.title = 'Initiative';
  row.append(init);

  const name = document.createElement('input');
  name.type = 'text';
  name.className = 'char-name';
  name.value = character.name;
  name.placeholder = 'Name…';
  name.dataset.act = 'name';
  name.title = character.name;   // a narrowed field clips; an <input> can't ellipsize
  row.append(name);

  const nameGrip = document.createElement('span');
  nameGrip.className = 'name-grip';
  nameGrip.title = 'Drag to resize the name column';
  row.append(nameGrip);

  const chips = document.createElement('div');
  chips.className = 'chips';
  for (const chip of character.chips) chips.append(chipEl(character, chip));
  row.append(chips);

  const actions = document.createElement('div');
  actions.className = 'row-actions';

  const add = document.createElement('button');
  add.className = 'icon-btn';
  add.dataset.act = 'add-chip';
  add.textContent = '+';
  add.title = 'Add a status to this character';

  const clear = document.createElement('button');
  clear.className = 'icon-btn';
  clear.dataset.act = 'clear-row';
  clear.textContent = '⊘';
  clear.title = 'Clear this character’s statuses';
  clear.disabled = character.chips.length === 0;

  const up = document.createElement('button');
  up.className = 'icon-btn arrow';
  up.dataset.act = 'move-up';
  up.textContent = '▲';
  up.title = 'Move up';
  up.disabled = index === 0;

  const down = document.createElement('button');
  down.className = 'icon-btn arrow';
  down.dataset.act = 'move-down';
  down.textContent = '▼';
  down.title = 'Move down';
  down.disabled = index === total - 1;

  const anchor = document.createElement('button');
  anchor.className = 'icon-btn anchor-btn ' + (character.anchored ? 'on' : 'off');
  anchor.dataset.act = 'anchor';
  anchor.textContent = '⚓';
  anchor.title = character.anchored
    ? 'Anchored — symbols are locked. Click to rearrange them.'
    : 'Unanchored — drag symbols to rearrange. Click to lock.';

  const del = document.createElement('button');
  del.className = 'icon-btn danger';
  del.dataset.act = 'del-char';
  del.textContent = '×';
  del.title = 'Remove this character';

  actions.append(add, clear, up, down, anchor, del);
  row.append(actions);
  return row;
}

function renderBoard() {
  const total = state.characters.length;
  board.classList.toggle('cols-2', state.layout.columns === 2);
  // An explicit row count is what makes grid-auto-flow: column fill downwards first.
  board.style.setProperty('--rows', Math.max(1, Math.ceil(total / 2)));
  board.replaceChildren(...state.characters.map((c, i) => rowEl(c, i, total)));
  boardEmpty.hidden = total > 0;
  $('#sort-init').disabled = total < 2;
  $('#clear-statuses').disabled = !state.characters.some((c) => c.chips.length);
}

/* ----------------------------------------------------------- board events */

board.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn || btn.dataset.act === 'name' || btn.dataset.act === 'init') return;

  const row = btn.closest('.char-row');
  const character = findChar(row.dataset.charId);
  if (!character) return;
  const act = btn.dataset.act;

  if (act === 'move-up' || act === 'move-down') {
    const from = state.characters.indexOf(character);
    const to = from + (act === 'move-up' ? -1 : 1);
    if (to < 0 || to >= state.characters.length) return;
    state.characters.splice(to, 0, state.characters.splice(from, 1)[0]);
    renderBoard();
    save();
    return;
  }

  if (act === 'inc' || act === 'dec') {
    const chipNode = btn.closest('.chip');
    const chip = character.chips.find((c) => c.id === chipNode.dataset.chipId);
    if (!chip) return;
    chip.value = Math.max(0, chip.value + (act === 'inc' ? 1 : -1));
    paintChipValue(chipNode, chip);
    save();
    return;
  }

  if (act === 'edit-value') {
    const chipNode = btn.closest('.chip');
    const chip = character.chips.find((c) => c.id === chipNode.dataset.chipId);
    if (chip) beginValueEdit(btn, chip);
    return;
  }

  if (act === 'drop-chip') {
    const chipId = btn.closest('.chip').dataset.chipId;
    character.chips = character.chips.filter((c) => c.id !== chipId);
    renderBoard();
    save();
    return;
  }

  if (act === 'clear-row') {
    if (!character.chips.length) return;
    character.chips = [];
    renderBoard();
    save();
    return;
  }

  if (act === 'anchor') {
    character.anchored = !character.anchored;
    renderBoard();
    save();
    return;
  }

  if (act === 'add-chip') {
    openPicker((symbolId) => {
      // A status that's on the board has at least one stack; starting at 0
      // meant every attach was followed by a pointless click of +.
      character.chips.push({ id: uid(), symbolId, value: 1 });
      renderBoard();
      save();
    });
    return;
  }

  if (act === 'del-char') {
    const label = character.name.trim() || 'this character';
    if (!confirm(`Remove ${label}?`)) return;
    state.characters = state.characters.filter((c) => c.id !== character.id);
    renderBoard();
    save();
  }
});

// Every row's grip drives the one shared --name-w, so the column moves as a unit.
board.addEventListener('pointerdown', (e) => {
  const grip = e.target.closest('.name-grip');
  if (!grip) return;
  e.preventDefault();
  const left = grip.closest('.char-row').querySelector('.char-name')
    .getBoundingClientRect().left;

  beginDrag(grip, (clientX) => {
    state.layout.nameWidth[nameKey()] = Math.min(LIMITS.name.max,
      Math.max(LIMITS.name.min, Math.round(clientX - left)));
    applyLayout();
  }, save);
});

// The number carries a tabindex, so keyboard users get at the edit box too.
board.addEventListener('keydown', (e) => {
  if (e.target.dataset.act !== 'edit-value') return;
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  e.target.click();
});

// Typing must not trigger a redraw, or the field loses focus mid-word.
board.addEventListener('input', (e) => {
  const act = e.target.dataset.act;
  if (act !== 'name' && act !== 'init') return;
  const character = findChar(e.target.closest('.char-row').dataset.charId);
  if (!character) return;

  if (act === 'name') {
    character.name = e.target.value;
    e.target.title = character.name;
  } else {
    const raw = e.target.value.trim();
    const n = Number.parseInt(raw, 10);
    character.init = raw === '' || Number.isNaN(n) ? null : n;
  }
  save();
});

/* ------------------------------------------------- sort by initiative */

function updateSortLabel() {
  const btn = $('#sort-init');
  // The arrow shows what the next click will do, so it's never ambiguous.
  btn.textContent = `Sort by init ${state.initSortDesc ? '↓' : '↑'}`;
  btn.title = state.initSortDesc
    ? 'Reorder characters by initiative, highest first'
    : 'Reorder characters by initiative, lowest first';
}

$('#sort-init').addEventListener('click', () => {
  const dir = state.initSortDesc ? -1 : 1;
  state.characters.sort((a, b) => {
    // Blanks always sink to the bottom, whichever way round the sort runs.
    if (a.init === null && b.init === null) return 0;
    if (a.init === null) return 1;
    if (b.init === null) return -1;
    return (a.init - b.init) * dir;
  });
  state.initSortDesc = !state.initSortDesc;
  updateSortLabel();
  renderBoard();
  save();
});

/* --------------------------------------------------- clear between fights */

$('#clear-statuses').addEventListener('click', () => {
  if (!state.characters.some((c) => c.chips.length)) return;
  if (!confirm('Clear all statuses from every character?')) return;
  for (const c of state.characters) c.chips = [];
  renderBoard();
  save();
});

$('#add-character').addEventListener('click', () => {
  state.characters.push({ id: uid(), name: '', init: null, anchored: true, chips: [] });
  renderBoard();
  save();
  const inputs = board.querySelectorAll('.char-name');
  inputs[inputs.length - 1]?.focus();
});

/* -------------------------------------------------- drag to reorder chips */
/* Only while a row is unanchored, and only within that same row.            */

let drag = null;      // { charId, chipId } — a chip moving within its row
let rowDrag = null;   // charId — a whole character row moving up or down

board.addEventListener('dragstart', (e) => {
  const row = e.target.closest('.char-row');

  // The grip drags the whole row, regardless of anchor state.
  if (e.target.closest('.row-grip')) {
    rowDrag = row.dataset.charId;
    row.classList.add('row-dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', rowDrag);
    e.dataTransfer.setDragImage(row, 24, row.offsetHeight / 2);
    return;
  }

  const chip = e.target.closest('.chip');
  if (!chip || !row || !row.classList.contains('unanchored')) {
    e.preventDefault();   // anchored rows don't move
    return;
  }
  drag = { charId: row.dataset.charId, chipId: chip.dataset.chipId };
  chip.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', chip.dataset.chipId);
});

function clearDropMarks() {
  for (const el of board.querySelectorAll('.drop-before, .drop-after, .drop-above, .drop-below')) {
    el.classList.remove('drop-before', 'drop-after', 'drop-above', 'drop-below');
  }
}

/** Where a row being dragged would land: an index into state.characters. */
function rowDropTarget(e) {
  const over = e.target.closest('.char-row');
  const from = state.characters.findIndex((c) => c.id === rowDrag);
  if (!over || over.dataset.charId === rowDrag) return { from, to: null, over: null };

  const box = over.getBoundingClientRect();
  const below = e.clientY >= box.top + box.height / 2;
  const overIndex = state.characters.findIndex((c) => c.id === over.dataset.charId);
  let to = overIndex + (below ? 1 : 0);
  if (from < to) to--;                    // the source is spliced out first
  return { from, to, over, below };
}

board.addEventListener('dragover', (e) => {
  if (rowDrag) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    clearDropMarks();
    const { over, below } = rowDropTarget(e);
    if (over) over.classList.add(below ? 'drop-below' : 'drop-above');
    return;
  }

  if (!drag) return;
  const row = e.target.closest('.char-row');
  // Refuse cross-row drops: the requirement is rearranging within one line.
  if (!row || row.dataset.charId !== drag.charId) return;

  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';

  clearDropMarks();
  const over = e.target.closest('.chip');
  if (!over || over.dataset.chipId === drag.chipId) return;
  const box = over.getBoundingClientRect();
  over.classList.add(e.clientX < box.left + box.width / 2 ? 'drop-before' : 'drop-after');
});

board.addEventListener('drop', (e) => {
  if (rowDrag) {
    e.preventDefault();
    const { from, to } = rowDropTarget(e);
    if (from >= 0 && to !== null && to !== from) {
      state.characters.splice(to, 0, state.characters.splice(from, 1)[0]);
      save();
    }
    rowDrag = null;
    renderBoard();
    return;
  }

  if (!drag) return;
  const row = e.target.closest('.char-row');
  if (!row || row.dataset.charId !== drag.charId) return;
  e.preventDefault();

  const character = findChar(drag.charId);
  const from = character.chips.findIndex((c) => c.id === drag.chipId);
  if (from < 0) return;

  const over = e.target.closest('.chip');
  if (over && over.dataset.chipId === drag.chipId) {   // dropped on itself
    drag = null;
    clearDropMarks();
    return;
  }

  let to;
  if (!over) {
    to = character.chips.length - 1;             // dropped on blank space: send to end
  } else {
    const box = over.getBoundingClientRect();
    const overIndex = character.chips.findIndex((c) => c.id === over.dataset.chipId);
    const after = e.clientX >= box.left + box.width / 2;
    to = overIndex + (after ? 1 : 0);
    if (from < to) to--;                          // account for removing the source first
  }

  const [moved] = character.chips.splice(from, 1);
  character.chips.splice(to, 0, moved);
  drag = null;
  renderBoard();
  save();
});

board.addEventListener('dragend', () => {
  drag = null;
  rowDrag = null;
  clearDropMarks();
  for (const el of board.querySelectorAll('.dragging')) el.classList.remove('dragging');
  for (const el of board.querySelectorAll('.row-dragging')) el.classList.remove('row-dragging');
});

/* ----------------------------------------------------------------- legend */

function legendRowEl(entry) {
  const row = document.createElement('div');
  row.className = 'legend-row';
  row.dataset.legendId = entry.id;

  const pick = document.createElement('button');
  pick.className = 'legend-pick';
  pick.dataset.act = 'pick';
  pick.title = 'Choose a symbol';
  if (entry.symbolId) {
    pick.append(iconImg(entry.symbolId, ''));
    const span = document.createElement('span');
    span.textContent = icons.get(entry.symbolId)?.label ?? entry.symbolId;
    pick.append(span);
  } else {
    const span = document.createElement('span');
    span.textContent = 'Symbol ▾';
    pick.append(span);
  }

  const note = document.createElement('input');
  note.type = 'text';
  note.value = entry.note;
  note.placeholder = 'What it means…';
  note.dataset.act = 'note';

  const del = document.createElement('button');
  del.className = 'icon-btn danger';
  del.dataset.act = 'del-legend';
  del.textContent = '×';
  del.title = 'Remove this legend row';

  row.append(pick, note, del);
  return row;
}

function renderLegend() {
  legendEl.replaceChildren(...state.legend.map(legendRowEl));
}

legendEl.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const id = btn.closest('.legend-row').dataset.legendId;
  const entry = state.legend.find((l) => l.id === id);
  if (!entry) return;

  if (btn.dataset.act === 'pick') {
    openPicker((symbolId) => {
      entry.symbolId = symbolId;
      renderLegend();
      renderBoard();   // chip tooltips follow the legend
      save();
    });
  } else if (btn.dataset.act === 'del-legend') {
    state.legend = state.legend.filter((l) => l.id !== id);
    renderLegend();
    renderBoard();
    save();
  }
});

legendEl.addEventListener('input', (e) => {
  if (e.target.dataset.act !== 'note') return;
  const id = e.target.closest('.legend-row').dataset.legendId;
  const entry = state.legend.find((l) => l.id === id);
  if (!entry) return;
  entry.note = e.target.value;
  save();
});

// Chip tooltips read the legend note, so refresh them once the note settles.
legendEl.addEventListener('change', (e) => {
  if (e.target.dataset.act === 'note') renderBoard();
});

$('#add-legend').addEventListener('click', () => {
  state.legend.push({ id: uid(), symbolId: null, note: '' });
  renderLegend();
  save();
});

/* ----------------------------------------------------------- saved lists */

function renderPresets() {
  presetsEl.replaceChildren(...state.presets.map((preset) => {
    const row = document.createElement('div');
    row.className = 'preset-row';
    row.dataset.presetId = preset.id;

    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = preset.name;
    name.title = `${preset.name} — ${preset.legend.length} symbol(s)`;

    const load = document.createElement('button');
    load.className = 'mini';
    load.dataset.act = 'load';
    load.textContent = 'Load';

    const del = document.createElement('button');
    del.className = 'mini danger';
    del.dataset.act = 'del';
    del.textContent = '×';
    del.title = 'Delete this list';

    row.append(name, load, del);
    return row;
  }));
}

$('#preset-save').addEventListener('click', () => {
  const input = $('#preset-name');
  const name = input.value.trim();
  if (!name) { input.focus(); return; }

  const legend = state.legend.map((l) => ({ symbolId: l.symbolId, note: l.note }));
  const existing = state.presets.find((p) => p.name.toLowerCase() === name.toLowerCase());
  if (existing) {
    if (!confirm(`Overwrite the list "${existing.name}"?`)) return;
    existing.legend = legend;
  } else {
    state.presets.push({ id: uid(), name, legend });
  }
  input.value = '';
  renderPresets();
  save();
});

presetsEl.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const id = btn.closest('.preset-row').dataset.presetId;
  const preset = state.presets.find((p) => p.id === id);
  if (!preset) return;

  if (btn.dataset.act === 'load') {
    state.legend = preset.legend.map((l) => ({ id: uid(), symbolId: l.symbolId, note: l.note }));
    renderLegend();
    renderBoard();
  } else {
    if (!confirm(`Delete the list "${preset.name}"?`)) return;
    state.presets = state.presets.filter((p) => p.id !== id);
    renderPresets();
  }
  save();
});

/* ----------------------------------------------------------------- picker */

const picker = $('#picker');
const pickerSearch = $('#picker-search');
const pickerResults = $('#picker-results');
const pickerSets = $('#picker-sets');
const pickerCount = $('#picker-count');
const MAX_RESULTS = 300;

let pickerCallback = null;
let activeSet = 'all';

/** Symbols placed in the legend — the ones this game actually uses. */
function legendSymbolIds() {
  return [...new Set(state.legend.map((l) => l.symbolId).filter(Boolean))];
}

function openPicker(onPick) {
  pickerCallback = onPick;
  pickerSearch.value = '';
  // Default to the legend when there is one: those are the symbols in play.
  activeSet = legendSymbolIds().length ? 'legend' : 'all';
  picker.hidden = false;
  renderPickerSets();
  renderPickerResults();
  pickerSearch.focus();
}

function closePicker() {
  picker.hidden = true;
  pickerCallback = null;
}

function renderPickerSets() {
  const sets = [
    ...(legendSymbolIds().length ? ['legend'] : []),
    'all',
    ...new Set([...icons.values()].map((i) => i.set)),
  ];

  pickerSets.replaceChildren(...sets.map((set) => {
    const b = document.createElement('button');
    b.className = 'set-tab' + (set === activeSet ? ' active' : '');
    b.dataset.set = set;
    b.textContent = set === 'all' ? 'All'
      : set === 'legend' ? 'Legend'
        : set === 'user' ? 'My icons'
          : set.charAt(0).toUpperCase() + set.slice(1);
    return b;
  }));
}

function renderPickerResults() {
  const q = pickerSearch.value.trim().toLowerCase();

  // In the legend tab, symbols carry the meaning you typed rather than a filename.
  const pool = activeSet === 'legend'
    ? legendSymbolIds().filter((id) => icons.has(id))
      .map((id) => ({ id, label: symbolName(id) }))
    : [...icons.values()]
      .filter((i) => activeSet === 'all' || i.set === activeSet)
      .map((i) => ({ id: i.id, label: i.label }));

  const matches = pool.filter((e) => !q || e.label.toLowerCase().includes(q));

  const shown = matches.slice(0, MAX_RESULTS);
  pickerResults.replaceChildren(...shown.map((entry) => {
    const b = document.createElement('button');
    b.className = 'picker-item';
    b.dataset.symbolId = entry.id;
    b.title = entry.label;

    const img = iconImg(entry.id, '');
    img.loading = 'lazy';
    const span = document.createElement('span');
    span.textContent = entry.label;

    b.append(img, span);
    return b;
  }));

  if (!icons.size) {
    pickerCount.textContent = 'No icons found — run: npm run fetch-icons';
  } else if (!matches.length) {
    pickerCount.textContent = 'No matches';
  } else if (matches.length > shown.length) {
    pickerCount.textContent = `${shown.length} of ${matches.length} — keep typing to narrow`;
  } else {
    pickerCount.textContent = `${matches.length} symbol${matches.length === 1 ? '' : 's'}`;
  }
}

pickerSearch.addEventListener('input', renderPickerResults);

pickerSets.addEventListener('click', (e) => {
  const tab = e.target.closest('[data-set]');
  if (!tab) return;
  activeSet = tab.dataset.set;
  renderPickerSets();
  renderPickerResults();
});

pickerResults.addEventListener('click', (e) => {
  const item = e.target.closest('[data-symbol-id]');
  if (!item || !pickerCallback) return;
  const cb = pickerCallback;
  closePicker();
  cb(item.dataset.symbolId);
});

$('#picker-close').addEventListener('click', closePicker);
picker.addEventListener('click', (e) => { if (e.target === picker) closePicker(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !picker.hidden) closePicker();
});

/* ------------------------------------------------------------------ icons */

async function refreshIcons() {
  const list = await window.api.listIcons();
  icons = new Map(list.map((i) => [i.id, i]));
  const mine = list.filter((i) => i.set === 'user').length;
  $('#icon-count').textContent =
    `${list.length} symbol${list.length === 1 ? '' : 's'} available` +
    (mine ? ` (${mine} imported)` : '');
}

$('#import-icon').addEventListener('click', async () => {
  const added = await window.api.importIcons();
  if (!added.length) return;
  await refreshIcons();
  renderPickerSets();
  renderPickerResults();
  renderBoard();
  renderLegend();
});

$('#open-folder').addEventListener('click', () => window.api.reveal('icons'));

/* -------------------------------------------------------------- lifecycle */

window.Store.onStatus((text) => { $('#save-state').textContent = text; });

window.addEventListener('beforeunload', () => { window.Store.flushNow(); });

(async function init() {
  await refreshIcons();
  state = await window.Store.load();
  clampSideWidth();
  applyLayout();
  updateSortLabel();
  renderBoard();
  renderLegend();
  renderPresets();
  window.__ready = true;   // waited on by tools/selftest.js
})();