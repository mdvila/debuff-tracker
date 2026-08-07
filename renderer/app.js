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

function rowEl(character) {
  const row = document.createElement('div');
  row.className = 'char-row' + (character.anchored ? '' : ' unanchored');
  row.dataset.charId = character.id;

  const name = document.createElement('input');
  name.type = 'text';
  name.className = 'char-name';
  name.value = character.name;
  name.placeholder = 'Name…';
  name.dataset.act = 'name';
  row.append(name);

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

  actions.append(add, anchor, del);
  row.append(actions);
  return row;
}

function renderBoard() {
  board.replaceChildren(...state.characters.map(rowEl));
  boardEmpty.hidden = state.characters.length > 0;
}

/* ----------------------------------------------------------- board events */

board.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn || btn.dataset.act === 'name') return;

  const row = btn.closest('.char-row');
  const character = findChar(row.dataset.charId);
  if (!character) return;
  const act = btn.dataset.act;

  if (act === 'inc' || act === 'dec') {
    const chipNode = btn.closest('.chip');
    const chip = character.chips.find((c) => c.id === chipNode.dataset.chipId);
    if (!chip) return;
    chip.value = Math.max(0, chip.value + (act === 'inc' ? 1 : -1));

    // Patch in place — a full redraw here would flicker every icon.
    const valueNode = chipNode.querySelector('.chip-value');
    valueNode.textContent = chip.value;
    valueNode.classList.toggle('zero', chip.value === 0);
    chipNode.querySelector('[data-act="dec"]').disabled = chip.value <= 0;
    save();
    return;
  }

  if (act === 'drop-chip') {
    const chipId = btn.closest('.chip').dataset.chipId;
    character.chips = character.chips.filter((c) => c.id !== chipId);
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
      character.chips.push({ id: uid(), symbolId, value: 0 });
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

// Typing a name must not trigger a redraw, or the field loses focus mid-word.
board.addEventListener('input', (e) => {
  if (e.target.dataset.act !== 'name') return;
  const character = findChar(e.target.closest('.char-row').dataset.charId);
  if (!character) return;
  character.name = e.target.value;
  save();
});

$('#add-character').addEventListener('click', () => {
  state.characters.push({ id: uid(), name: '', anchored: true, chips: [] });
  renderBoard();
  save();
  const inputs = board.querySelectorAll('.char-name');
  inputs[inputs.length - 1]?.focus();
});

/* -------------------------------------------------- drag to reorder chips */
/* Only while a row is unanchored, and only within that same row.            */

let drag = null;   // { charId, chipId }

board.addEventListener('dragstart', (e) => {
  const chip = e.target.closest('.chip');
  const row = e.target.closest('.char-row');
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
  for (const el of board.querySelectorAll('.drop-before, .drop-after')) {
    el.classList.remove('drop-before', 'drop-after');
  }
}

board.addEventListener('dragover', (e) => {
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
  clearDropMarks();
  for (const el of board.querySelectorAll('.dragging')) el.classList.remove('dragging');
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
  renderBoard();
  renderLegend();
  renderPresets();
  window.__ready = true;   // waited on by tools/selftest.js
})();