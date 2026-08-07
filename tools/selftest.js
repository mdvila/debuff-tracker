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
  report.chipTitles = names(rows()[0]);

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
    chipCounts: rows.map((r) => r.querySelectorAll('.chip').length),
    values: rows.map((r) => [...r.querySelectorAll('.chip-value')].map((v) => v.textContent)),
    anchored: rows.map((r) => !r.classList.contains('unanchored')),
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
      check('board written to data.json', saved.characters.length === 2,
        `${saved.characters.length} characters`);
      check('character names persisted',
        saved.characters.map((c) => c.name).join() === 'Norma,Sofia',
        saved.characters.map((c) => c.name).join());
      check('chip values persisted',
        JSON.stringify(saved.characters[0].chips.map((c) => c.value)) === '[1,5]',
        JSON.stringify(saved.characters[0].chips.map((c) => c.value)));
      check('anchor state persisted',
        saved.characters[0].anchored === true && saved.characters[1].anchored === false,
        `${saved.characters[0].anchored}/${saved.characters[1].anchored}`);
      check('presets persisted', saved.presets.length === 1);

      // --- reload from disk --------------------------------------------------
      win.reload();
      await new Promise((res) => win.webContents.once('did-finish-load', res));
      const a = await win.webContents.executeJavaScript(AFTER_RELOAD, true);

      check('board restored after restart',
        a.names.join() === 'Norma,Sofia' && JSON.stringify(a.chipCounts) === '[2,1]',
        `${a.names.join()} ${JSON.stringify(a.chipCounts)}`);
      check('values restored after restart',
        JSON.stringify(a.values[0]) === '["1","5"]', JSON.stringify(a.values[0]));
      check('anchor states restored', JSON.stringify(a.anchored) === '[true,false]',
        JSON.stringify(a.anchored));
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