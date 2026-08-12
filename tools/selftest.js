'use strict';

/**
 * End-to-end check. Drives the real UI in a real window, then inspects what
 * landed on disk and what survives a reload.
 *
 *   npm run selftest
 *
 * Runs against a throwaway userData dir (see main.js), so it never touches a
 * real board. Exits 0 on pass, 1 on failure.
 */

const { app } = require('electron');
const fs = require('node:fs');

const results = [];
const check = (name, pass, detail = '') => results.push({ name, pass, detail });

/* ------------------------------------------------ script run in the page */
/* Returns a plain report object; all assertions happen back in main.       */

const SCENARIO = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const click = (el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  const type  = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
  const fire  = (el, t) => el.dispatchEvent(new Event(t, { bubbles: true }));
  const rows  = () => [...document.querySelectorAll('.char-row')];
  const chips = (row) => [...row.querySelectorAll('.chip')];
  const names = (row) => chips(row).map((c) => c.title);

  window.confirm = () => true;   // don't block on destructive prompts

  for (let i = 0; i < 100 && !window.__ready; i++) await sleep(50);
  if (!window.__ready) return { fatal: 'renderer never became ready' };

  const report = {};
  report.iconCount = document.querySelector('#icon-count').textContent;

  async function addChip(row, label) {
    click(row.querySelector('[data-act="add-chip"]'));
    await sleep(10);
    const all = document.querySelector('#picker-sets [data-set="all"]');
    if (all) { click(all); await sleep(10); }
    type(document.querySelector('#picker-search'), label);
    await sleep(10);
    const items = [...document.querySelectorAll('#picker-results .picker-item')];
    const exact = items.find((i) => i.title === label) || items[0];
    if (!exact) return false;
    click(exact);
    await sleep(10);
    return true;
  }

  // --- build the example from the brief -----------------------------------
  click(document.querySelector('#add-character'));
  await sleep(10);
  type(rows()[0].querySelector('.char-name'), 'Norma');
  report.pickedRupture = await addChip(rows()[0], 'Rupture');
  report.pickedBleed   = await addChip(rows()[0], 'Bleed');
  report.chipCount     = chips(rows()[0]).length;
  // a status that has just been attached exists, so it starts at 1, not 0
  report.freshValues   = chips(rows()[0]).map((x) => x.querySelector('.chip-value').textContent);

  // --- counters ------------------------------------------------------------
  let c = chips(rows()[0]);
  for (let i = 0; i < 4; i++) click(c[0].querySelector('[data-act="inc"]'));   // 1 -> 5
  report.values = chips(rows()[0]).map((x) => x.querySelector('.chip-value').textContent);

  // clamp: three decrements on a value of 1 must stop at 0, not go negative
  c = chips(rows()[0]);
  for (let i = 0; i < 3; i++) click(c[1].querySelector('[data-act="dec"]'));
  report.clamped = chips(rows()[0])[1].querySelector('.chip-value').textContent;
  report.decDisabledAtZero = chips(rows()[0])[1].querySelector('[data-act="dec"]').disabled;
  click(chips(rows()[0])[1].querySelector('[data-act="inc"]'));   // back to 1

  // --- typing a number straight into the chip ------------------------------
  async function editValue(chipNode, text, key = 'Enter') {
    click(chipNode.querySelector('.chip-value'));
    await sleep(10);
    const box = chipNode.querySelector('.chip-value-input');
    if (!box) return null;
    box.value = text;
    box.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    await sleep(10);
    return chipNode.querySelector('.chip-value').textContent;
  }

  const target = () => chips(rows()[0])[1];
  report.editSet     = await editValue(target(), '12');            // replace outright
  report.editAdd     = await editValue(target(), '+5');            // 12 + 5
  report.editSub     = await editValue(target(), '-3');            // 17 - 3
  report.editGarbage = await editValue(target(), 'abc');           // ignored, stays 14
  report.editEscaped = await editValue(target(), '7', 'Escape');   // cancelled, stays 14
  report.editClamped = await editValue(target(), '-99');           // stops at 0
  report.editDecDisabled = target().querySelector('[data-act="dec"]').disabled;
  report.editRestored = await editValue(target(), '1');            // back to 1 for later checks

  // --- anchor: drag must be inert while anchored ---------------------------
  function drag(src, target, after) {
    const dt = new DataTransfer();
    src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    const b = target.getBoundingClientRect();
    const x = after ? b.right - 2 : b.left + 2;
    const y = b.top + b.height / 2;
    const opts = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y };
    target.dispatchEvent(new DragEvent('dragover', opts));
    target.dispatchEvent(new DragEvent('drop', opts));
    src.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
  }

  report.orderBefore = names(rows()[0]);
  c = chips(rows()[0]);
  drag(c[0], c[1], true);
  await sleep(10);
  report.orderWhileAnchored = names(rows()[0]);

  // --- unanchor and reorder ------------------------------------------------
  click(rows()[0].querySelector('[data-act="anchor"]'));
  await sleep(10);
  report.unanchoredClass = rows()[0].classList.contains('unanchored');
  report.draggableWhenUnanchored = chips(rows()[0])[0].draggable;

  c = chips(rows()[0]);
  drag(c[0], c[1], true);
  await sleep(10);
  report.orderAfterDrag = names(rows()[0]);
  report.valuesAfterDrag = chips(rows()[0]).map((x) => x.querySelector('.chip-value').textContent);

  // editing on an unanchored row is the case the draggable toggle exists for
  report.editWhileUnanchored = await editValue(chips(rows()[0])[0], '+2');   // 1 -> 3
  report.draggableAfterEdit = chips(rows()[0])[0].draggable;
  await editValue(chips(rows()[0])[0], '1');                                 // back to 1

  // --- a chip must not cross into another character's row ------------------
  click(document.querySelector('#add-character'));
  await sleep(10);
  type(rows()[1].querySelector('.char-name'), 'Sofia');
  await addChip(rows()[1], 'Sinking');
  click(rows()[1].querySelector('[data-act="anchor"]'));   // unanchor target too
  await sleep(10);

  drag(chips(rows()[0])[0], chips(rows()[1])[0], true);
  await sleep(10);
  report.rowACountAfterCross = chips(rows()[0]).length;
  report.rowBCountAfterCross = chips(rows()[1]).length;

  click(rows()[0].querySelector('[data-act="anchor"]'));   // re-anchor Norma
  await sleep(10);
  report.reanchored = !rows()[0].classList.contains('unanchored');
  report.draggableWhenReanchored = chips(rows()[0])[0].draggable;

  // --- moving rows with the arrows ----------------------------------------
  const order = () => rows().map((r) => r.querySelector('.char-name').value);
  report.rowOrder = order();
  report.firstUpDisabled = rows()[0].querySelector('[data-act="move-up"]').disabled;
  report.lastDownDisabled = rows().at(-1).querySelector('[data-act="move-down"]').disabled;

  click(rows()[1].querySelector('[data-act="move-up"]'));
  await sleep(10);
  report.orderAfterUp = order();
  click(rows()[0].querySelector('[data-act="move-down"]'));
  await sleep(10);
  report.orderAfterDown = order();

  // chips must survive the move, not just the names
  report.chipCountsAfterMove = rows().map((r) => r.querySelectorAll('.chip').length);

  // --- moving rows by dragging the grip ------------------------------------
  function dragRow(srcRow, targetRow, below) {
    const dt = new DataTransfer();
    const grip = srcRow.querySelector('.row-grip');
    grip.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    const b = targetRow.getBoundingClientRect();
    const y = below ? b.bottom - 2 : b.top + 2;
    const opts = { bubbles: true, cancelable: true, dataTransfer: dt,
      clientX: b.left + 10, clientY: y };
    targetRow.dispatchEvent(new DragEvent('dragover', opts));
    targetRow.dispatchEvent(new DragEvent('drop', opts));
    grip.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
  }

  dragRow(rows()[0], rows()[1], true);     // drop first row below the second
  await sleep(10);
  report.orderAfterRowDrag = order();

  // dragging a chip must reorder chips without moving the row
  const beforeChipDrag = order();
  const multiIdx = rows().findIndex((r) => r.querySelectorAll('.chip').length > 1);
  click(rows()[multiIdx].querySelector('[data-act="anchor"]'));   // unanchor for chip drag
  await sleep(10);
  const cc = chips(rows()[multiIdx]);
  drag(cc[0], cc[1], true);
  await sleep(10);
  report.orderUnchangedByChipDrag =
    JSON.stringify(order()) === JSON.stringify(beforeChipDrag);
  click(rows()[multiIdx].querySelector('[data-act="anchor"]'));   // re-anchor
  await sleep(10);

  // --- initiative ----------------------------------------------------------
  const initInputs = () => rows().map((r) => r.querySelector('.char-init'));
  type(initInputs()[0], '7');
  type(initInputs()[1], '18');
  await sleep(10);
  report.initValues = initInputs().map((i) => i.value);

  // a third character with no initiative must sink to the bottom either way
  click(document.querySelector('#add-character'));
  await sleep(10);
  type(rows().at(-1).querySelector('.char-name'), 'Ghost');
  await sleep(10);

  report.sortLabelBefore = document.querySelector('#sort-init').textContent;
  click(document.querySelector('#sort-init'));
  await sleep(10);
  report.orderSortedDesc = order();
  report.initSortedDesc = initInputs().map((i) => i.value);
  report.sortLabelAfter = document.querySelector('#sort-init').textContent;

  click(document.querySelector('#sort-init'));
  await sleep(10);
  report.orderSortedAsc = order();
  report.initSortedAsc = initInputs().map((i) => i.value);

  // --- legend --------------------------------------------------------------
  click(document.querySelector('#add-legend'));
  await sleep(10);
  click(document.querySelector('.legend-pick'));
  await sleep(10);
  type(document.querySelector('#picker-search'), 'Rupture');
  await sleep(10);
  const rup = [...document.querySelectorAll('#picker-results .picker-item')]
    .find((i) => i.title === 'Rupture');
  if (rup) click(rup);
  await sleep(10);
  const note = document.querySelector('.legend-row input[data-act="note"]');
  type(note, 'Burst damage on hit');
  fire(note, 'change');
  await sleep(10);
  report.legendRows = document.querySelectorAll('.legend-row').length;
  report.chipTitles = rows().flatMap((r) => names(r));

  // once a legend exists the picker should open on it, named by the note
  click(rows()[0].querySelector('[data-act="add-chip"]'));
  await sleep(20);
  report.pickerDefaultTab =
    document.querySelector('#picker-sets .set-tab.active')?.textContent;
  report.pickerLegendLabels =
    [...document.querySelectorAll('#picker-results .picker-item')].map((i) => i.title);
  click(document.querySelector('#picker-close'));
  await sleep(10);

  // --- saved lists ---------------------------------------------------------
  type(document.querySelector('#preset-name'), 'Session 1');
  click(document.querySelector('#preset-save'));
  await sleep(10);
  report.presetCount = document.querySelectorAll('.preset-row').length;

  click(document.querySelector('[data-act="del-legend"]'));   // wipe the legend
  await sleep(10);
  report.legendAfterClear = document.querySelectorAll('.legend-row').length;

  click(document.querySelector('.preset-row [data-act="load"]'));
  await sleep(10);
  report.legendAfterLoad = document.querySelectorAll('.legend-row').length;
  report.noteAfterLoad =
    document.querySelector('.legend-row input[data-act="note"]')?.value;

  // --- broken image detection ---------------------------------------------
  report.brokenImages = [...document.querySelectorAll('img')]
    .filter((i) => i.complete && i.naturalWidth === 0).length;

  await sleep(600);   // let the debounced write land
  return report;
})()`;

/* Clearing runs last: it empties the board the persistence checks rely on. */
const CLEAR_SCENARIO = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const click = (el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  const rows = () => [...document.querySelectorAll('.char-row')];
  const counts = () => rows().map((r) => r.querySelectorAll('.chip').length);

  window.confirm = () => true;
  for (let i = 0; i < 100 && !window.__ready; i++) await sleep(50);

  const report = {};
  report.countsBefore = counts();
  report.emptyRowClearDisabled =
    rows().at(-1).querySelector('[data-act="clear-row"]').disabled;
  report.headerEnabledBefore = !document.querySelector('#clear-statuses').disabled;

  // one row's clear must leave every other row alone
  click(rows()[1].querySelector('[data-act="clear-row"]'));
  await sleep(10);
  report.countsAfterRowClear = counts();

  click(document.querySelector('#clear-statuses'));
  await sleep(10);
  report.countsAfterBoardClear = counts();
  report.namesAfterClear = rows().map((r) => r.querySelector('.char-name').value);
  report.legendAfterClear = document.querySelectorAll('.legend-row').length;
  report.headerDisabledAfter = document.querySelector('#clear-statuses').disabled;

  await sleep(600);   // let the debounced write land
  return report;
})()`;

/* Layout runs after clearing: it only needs rows, not chips. */
const LAYOUT_SCENARIO = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const click = (el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  const rows = () => [...document.querySelectorAll('.char-row')];
  const order = () => rows().map((r) => r.querySelector('.char-name').value);
  const board = document.querySelector('#board');
  const toggle = document.querySelector('#toggle-columns');
  const splitter = document.querySelector('#v-split');
  const cssVar = (el, n) => getComputedStyle(el).getPropertyValue(n).trim();
  const twoCols = () => board.classList.contains('cols-2');

  const pdown = (el, x) => el.dispatchEvent(
    new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: x }));
  const pmove = (x) => window.dispatchEvent(
    new PointerEvent('pointermove', { bubbles: true, clientX: x }));
  const pup = () => window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  const dragTo = (handle, from, to) => { pdown(handle, from); pmove(to); pup(); };

  for (let i = 0; i < 100 && !window.__ready; i++) await sleep(50);
  const report = {};

  // --- the columns toggle ---------------------------------------------------
  report.colsDefault = twoCols();
  report.labelOne = toggle.textContent;

  click(toggle);
  await sleep(10);
  report.colsAfterToggle = twoCols();
  report.labelTwo = toggle.textContent;
  report.rowsVar = cssVar(board, '--rows');          // 3 characters -> 2 rows
  report.nameWidthTwo = cssVar(document.body, '--name-w');

  click(toggle);
  await sleep(10);
  report.colsBack = twoCols();
  report.nameWidthOne = cssVar(document.body, '--name-w');

  // --- dragging the name column, and it surviving a toggle round trip -------
  click(toggle);                                     // back to two columns
  await sleep(10);
  const grip = document.querySelector('.name-grip');
  const nameLeft = grip.closest('.char-row').querySelector('.char-name')
    .getBoundingClientRect().left;
  dragTo(grip, nameLeft + 110, nameLeft + 140);
  await sleep(10);
  report.nameWidthDragged = cssVar(document.body, '--name-w');

  click(toggle);
  await sleep(10);
  report.nameWidthOneAfterDrag = cssVar(document.body, '--name-w');
  click(toggle);
  await sleep(10);
  report.nameWidthTwoRestored = cssVar(document.body, '--name-w');

  // --- dragging the pane divider -------------------------------------------
  const w = window.innerWidth;
  dragTo(splitter, w - 323, w - 403);
  await sleep(10);
  report.sideDragged = cssVar(document.body, '--side-w');

  dragTo(splitter, w - 403, w + 200);                // shoved past the minimum
  await sleep(10);
  report.sideClamped = cssVar(document.body, '--side-w');

  splitter.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  await sleep(10);
  report.sideReset = cssVar(document.body, '--side-w');

  // --- reordering still works while split into columns ---------------------
  report.orderBefore = order();
  click(rows()[1].querySelector('[data-act="move-up"]'));
  await sleep(10);
  report.orderAfterUp = order();
  click(rows()[0].querySelector('[data-act="move-down"]'));
  await sleep(10);
  report.orderRestored = order();

  await sleep(600);   // let the debounced write land
  return report;
})()`;

const AFTER_LAYOUT_RELOAD = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 100 && !window.__ready; i++) await sleep(50);
  const cssVar = (n) => getComputedStyle(document.body).getPropertyValue(n).trim();
  return {
    twoCols: document.querySelector('#board').classList.contains('cols-2'),
    sideWidth: cssVar('--side-w'),
    nameWidth: cssVar('--name-w'),
    label: document.querySelector('#toggle-columns').textContent,
  };
})()`;

const AFTER_RELOAD = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 100 && !window.__ready; i++) await sleep(50);
  const rows = [...document.querySelectorAll('.char-row')];
  return {
    ready: !!window.__ready,
    names: rows.map((r) => r.querySelector('.char-name').value),
    inits: rows.map((r) => r.querySelector('.char-init').value),
    chipCounts: rows.map((r) => r.querySelectorAll('.chip').length),
    values: rows.map((r) => [...r.querySelectorAll('.chip-value')].map((v) => v.textContent)),
    anchored: rows.map((r) => !r.classList.contains('unanchored')),
    sortLabel: document.querySelector('#sort-init').textContent,
    legendRows: document.querySelectorAll('.legend-row').length,
    presets: document.querySelectorAll('.preset-row').length,
    brokenImages: [...document.querySelectorAll('img')]
      .filter((i) => i.complete && i.naturalWidth === 0).length,
  };
})()`;

/* ------------------------------------------------------------------- run */

module.exports = function selftest(win, dataFile) {
  win.webContents.once('did-finish-load', async () => {
    try {
      const r = await win.webContents.executeJavaScript(SCENARIO, true);
      if (r.fatal) throw new Error(r.fatal);

      console.log(`\nicons: ${r.iconCount}`);

      check('symbol picker finds icons by name', r.pickedRupture && r.pickedBleed);
      check('two chips attached to one character', r.chipCount === 2, `got ${r.chipCount}`);
      check('a new status starts at 1', JSON.stringify(r.freshValues) === '["1","1"]',
        JSON.stringify(r.freshValues));
      check('+ increments to 5 and 1', JSON.stringify(r.values) === '["5","1"]',
        JSON.stringify(r.values));
      check('- clamps at 0', r.clamped === '0', `got ${r.clamped}`);
      check('- disabled at 0', r.decDisabledAtZero === true);

      // --- typing into the number ------------------------------------------
      check('a typed number replaces the value', r.editSet === '12', `got ${r.editSet}`);
      check('+5 adds to the value', r.editAdd === '17', `got ${r.editAdd}`);
      check('-3 subtracts from the value', r.editSub === '14', `got ${r.editSub}`);
      check('garbage input leaves the value alone', r.editGarbage === '14',
        `got ${r.editGarbage}`);
      check('Escape cancels an edit', r.editEscaped === '14', `got ${r.editEscaped}`);
      check('subtracting past zero clamps at 0', r.editClamped === '0', `got ${r.editClamped}`);
      check('- disabled after an edit lands on 0', r.editDecDisabled === true);
      check('the edited value is back to 1', r.editRestored === '1', `got ${r.editRestored}`);

      check('anchored row rejects drag',
        JSON.stringify(r.orderWhileAnchored) === JSON.stringify(r.orderBefore),
        `${r.orderBefore} -> ${r.orderWhileAnchored}`);
      check('anchor toggle unanchors the row', r.unanchoredClass === true);
      check('chips become draggable when unanchored', r.draggableWhenUnanchored === true);
      check('unanchored row reorders chips',
        JSON.stringify(r.orderAfterDrag) === JSON.stringify([...r.orderBefore].reverse()),
        `${r.orderBefore} -> ${r.orderAfterDrag}`);
      check('values travel with their symbol',
        JSON.stringify(r.valuesAfterDrag) === '["1","5"]', JSON.stringify(r.valuesAfterDrag));
      check('a value can be typed on an unanchored row', r.editWhileUnanchored === '3',
        `got ${r.editWhileUnanchored}`);
      check('the chip is draggable again after an edit', r.draggableAfterEdit === true);
      check('chip cannot move to another character',
        r.rowACountAfterCross === 2 && r.rowBCountAfterCross === 1,
        `${r.rowACountAfterCross}/${r.rowBCountAfterCross}`);
      check('re-anchoring locks chips again',
        r.reanchored === true && r.draggableWhenReanchored === false);

      // --- row reordering ---------------------------------------------------
      check('up arrow disabled on the first row', r.firstUpDisabled === true);
      check('down arrow disabled on the last row', r.lastDownDisabled === true);
      check('up arrow moves a row up',
        JSON.stringify(r.orderAfterUp) === '["Sofia","Norma"]', JSON.stringify(r.orderAfterUp));
      check('down arrow moves a row down',
        JSON.stringify(r.orderAfterDown) === '["Norma","Sofia"]', JSON.stringify(r.orderAfterDown));
      check('chips stay with their row when it moves',
        JSON.stringify(r.chipCountsAfterMove) === '[2,1]',
        JSON.stringify(r.chipCountsAfterMove));
      check('dragging the grip reorders rows',
        JSON.stringify(r.orderAfterRowDrag) === '["Sofia","Norma"]',
        JSON.stringify(r.orderAfterRowDrag));
      check('dragging a chip does not move its row', r.orderUnchangedByChipDrag === true);

      // --- initiative -------------------------------------------------------
      check('initiative accepts numbers',
        JSON.stringify(r.initValues) === '["7","18"]', JSON.stringify(r.initValues));
      check('sort button starts descending', r.sortLabelBefore === 'Sort by init ↓',
        r.sortLabelBefore);
      check('sorts by initiative, highest first',
        JSON.stringify(r.orderSortedDesc) === '["Norma","Sofia","Ghost"]',
        JSON.stringify(r.orderSortedDesc));
      check('blank initiative sinks to the bottom (desc)',
        JSON.stringify(r.initSortedDesc) === '["18","7",""]', JSON.stringify(r.initSortedDesc));
      check('sort button flips to ascending', r.sortLabelAfter === 'Sort by init ↑',
        r.sortLabelAfter);
      check('sorts by initiative, lowest first',
        JSON.stringify(r.orderSortedAsc) === '["Sofia","Norma","Ghost"]',
        JSON.stringify(r.orderSortedAsc));
      check('blank initiative sinks to the bottom (asc)',
        JSON.stringify(r.initSortedAsc) === '["7","18",""]', JSON.stringify(r.initSortedAsc));

      check('legend row added with symbol', r.legendRows === 1, `got ${r.legendRows}`);
      check('legend note renames the chip',
        r.chipTitles.includes('Burst damage on hit'), JSON.stringify(r.chipTitles));

      check('picker opens on the legend once one exists',
        r.pickerDefaultTab === 'Legend', String(r.pickerDefaultTab));
      check('legend symbols listed by their meaning',
        JSON.stringify(r.pickerLegendLabels) === '["Burst damage on hit"]',
        JSON.stringify(r.pickerLegendLabels));

      check('legend saved as a named list', r.presetCount === 1);
      check('legend cleared', r.legendAfterClear === 0);
      check('saved list reloads the legend', r.legendAfterLoad === 1);
      check('reloaded list keeps its note', r.noteAfterLoad === 'Burst damage on hit',
        String(r.noteAfterLoad));
      check('all icons rendered', r.brokenImages === 0, `${r.brokenImages} broken`);

      // --- what actually hit the disk ---------------------------------------
      const saved = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
      const norma = saved.characters.find((c) => c.name === 'Norma');
      check('board written to data.json', saved.characters.length === 3,
        `${saved.characters.length} characters`);
      check('row order persisted',
        saved.characters.map((c) => c.name).join() === 'Sofia,Norma,Ghost',
        saved.characters.map((c) => c.name).join());
      check('initiative persisted',
        JSON.stringify(saved.characters.map((c) => c.init)) === '[7,18,null]',
        JSON.stringify(saved.characters.map((c) => c.init)));
      // [5,1] not [1,5]: the chip-drag test above reversed them a second time
      check('chip values persisted',
        JSON.stringify(norma.chips.map((c) => c.value)) === '[5,1]',
        JSON.stringify(norma.chips.map((c) => c.value)));
      check('anchor state persisted',
        JSON.stringify(saved.characters.map((c) => c.anchored)) === '[false,true,true]',
        JSON.stringify(saved.characters.map((c) => c.anchored)));
      check('sort direction persisted', saved.initSortDesc === true, String(saved.initSortDesc));
      check('presets persisted', saved.presets.length === 1);

      // --- reload from disk --------------------------------------------------
      win.reload();
      await new Promise((res) => win.webContents.once('did-finish-load', res));
      const a = await win.webContents.executeJavaScript(AFTER_RELOAD, true);

      check('board restored after restart',
        a.names.join() === 'Sofia,Norma,Ghost' && JSON.stringify(a.chipCounts) === '[1,2,0]',
        `${a.names.join()} ${JSON.stringify(a.chipCounts)}`);
      check('row order restored after restart',
        a.names.join() === 'Sofia,Norma,Ghost', a.names.join());
      check('initiative restored after restart',
        JSON.stringify(a.inits) === '["7","18",""]', JSON.stringify(a.inits));
      check('values restored after restart',
        JSON.stringify(a.values[1]) === '["5","1"]', JSON.stringify(a.values[1]));
      check('anchor states restored', JSON.stringify(a.anchored) === '[false,true,true]',
        JSON.stringify(a.anchored));
      check('sort direction restored', a.sortLabel === 'Sort by init ↓', a.sortLabel);
      check('legend restored', a.legendRows === 1);
      check('saved lists restored', a.presets === 1);
      check('icons render after restart', a.brokenImages === 0, `${a.brokenImages} broken`);

      // --- clearing between fights -------------------------------------------
      const cl = await win.webContents.executeJavaScript(CLEAR_SCENARIO, true);
      check('clear is dead on a row with no statuses', cl.emptyRowClearDisabled === true);
      check('clear statuses is live while chips exist', cl.headerEnabledBefore === true);
      check('a row clear empties only that row',
        JSON.stringify(cl.countsBefore) === '[1,2,0]'
        && JSON.stringify(cl.countsAfterRowClear) === '[1,0,0]',
        `${JSON.stringify(cl.countsBefore)} -> ${JSON.stringify(cl.countsAfterRowClear)}`);
      check('clear statuses empties every row',
        JSON.stringify(cl.countsAfterBoardClear) === '[0,0,0]',
        JSON.stringify(cl.countsAfterBoardClear));
      check('characters survive the clear', cl.namesAfterClear.join() === 'Sofia,Norma,Ghost',
        cl.namesAfterClear.join());
      check('the legend survives the clear', cl.legendAfterClear === 1,
        String(cl.legendAfterClear));
      check('clear statuses disables once the board is empty',
        cl.headerDisabledAfter === true);

      const cleared = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
      check('the cleared board is what hit the disk',
        cleared.characters.length === 3
        && cleared.characters.every((c) => c.chips.length === 0),
        JSON.stringify(cleared.characters.map((c) => c.chips.length)));
      check('the clear did not touch the saved lists', cleared.presets.length === 1);

      // --- adjustable layout --------------------------------------------------
      const ly = await win.webContents.executeJavaScript(LAYOUT_SCENARIO, true);
      check('the board starts as a single list', ly.colsDefault === false);
      check('the toggle names the current layout',
        ly.labelOne === '1 column' && ly.labelTwo === '2 columns',
        `${ly.labelOne} / ${ly.labelTwo}`);
      check('the toggle splits the board in two', ly.colsAfterToggle === true);
      check('an odd cast rounds the first column up', ly.rowsVar === '2', ly.rowsVar);
      check('the toggle returns to a single list', ly.colsBack === false);

      check('the name column narrows on two columns', ly.nameWidthTwo === '110px',
        ly.nameWidthTwo);
      check('the name column returns to its one-column width', ly.nameWidthOne === '170px',
        ly.nameWidthOne);
      check('the name column can be dragged', ly.nameWidthDragged === '140px',
        ly.nameWidthDragged);
      check('each column count keeps its own name width',
        ly.nameWidthOneAfterDrag === '170px' && ly.nameWidthTwoRestored === '140px',
        `${ly.nameWidthOneAfterDrag} / ${ly.nameWidthTwoRestored}`);

      check('the divider resizes the side panel', ly.sideDragged === '400px', ly.sideDragged);
      check('the divider clamps at its minimum', ly.sideClamped === '220px', ly.sideClamped);
      check('double-clicking the divider resets it', ly.sideReset === '320px', ly.sideReset);

      check('rows still reorder while split into columns',
        JSON.stringify(ly.orderAfterUp) === '["Norma","Sofia","Ghost"]'
        && JSON.stringify(ly.orderRestored) === JSON.stringify(ly.orderBefore),
        `${JSON.stringify(ly.orderAfterUp)} / ${JSON.stringify(ly.orderRestored)}`);

      const withLayout = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
      check('layout persisted',
        withLayout.layout.columns === 2
        && withLayout.layout.sideWidth === 320
        && withLayout.layout.nameWidth.one === 170
        && withLayout.layout.nameWidth.two === 140,
        JSON.stringify(withLayout.layout));

      win.reload();
      await new Promise((res) => win.webContents.once('did-finish-load', res));
      const lr = await win.webContents.executeJavaScript(AFTER_LAYOUT_RELOAD, true);
      check('two columns restored after restart', lr.twoCols === true);
      check('divider position restored after restart', lr.sideWidth === '320px', lr.sideWidth);
      check('name width restored after restart', lr.nameWidth === '140px', lr.nameWidth);
      check('the toggle label matches the restored layout', lr.label === '2 columns', lr.label);
    } catch (err) {
      check('self-test ran to completion', false, err.message);
    }

    let failed = 0;
    console.log('');
    for (const { name, pass, detail } of results) {
      if (!pass) failed++;
      console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail && !pass ? `  [${detail}]` : ''}`);
    }
    console.log(`\n${results.length - failed}/${results.length} passed`);
    app.exit(failed ? 1 : 0);
  });
};