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

  // --- counters ------------------------------------------------------------
  let c = chips(rows()[0]);
  for (let i = 0; i < 5; i++) click(c[0].querySelector('[data-act="inc"]'));
  click(c[1].querySelector('[data-act="inc"]'));
  report.values = chips(rows()[0]).map((x) => x.querySelector('.chip-value').textContent);

  // clamp: three decrements on a value of 1 must stop at 0, not go negative
  c = chips(rows()[0]);
  for (let i = 0; i < 3; i++) click(c[1].querySelector('[data-act="dec"]'));
  report.clamped = chips(rows()[0])[1].querySelector('.chip-value').textContent;
  report.decDisabledAtZero = chips(rows()[0])[1].querySelector('[data-act="dec"]').disabled;
  click(chips(rows()[0])[1].querySelector('[data-act="inc"]'));   // back to 1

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
      check('+ increments to 5 and 1', JSON.stringify(r.values) === '["5","1"]',
        JSON.stringify(r.values));
      check('- clamps at 0', r.clamped === '0', `got ${r.clamped}`);
      check('- disabled at 0', r.decDisabledAtZero === true);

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