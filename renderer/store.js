'use strict';

/**
 * Board persistence. Every mutation calls Store.save(state); writes are debounced
 * so a burst of +/- clicks results in one disk write.
 */
window.Store = (() => {
  const DEBOUNCE_MS = 300;

  let timer = null;
  let pending = null;
  let onStatus = () => {};

  function blankState() {
    return {
      version: 1,
      characters: [],
      legend: [],
      presets: [],
      initSortDesc: true,   // direction the next "Sort by init" click will use
    };
  }

  /** Tolerate hand-edited or older files rather than throwing them away. */
  function normalise(raw) {
    const base = blankState();
    if (!raw || typeof raw !== 'object') return base;

    base.characters = (Array.isArray(raw.characters) ? raw.characters : []).map((c) => ({
      id: c.id || crypto.randomUUID(),
      name: typeof c.name === 'string' ? c.name : '',
      init: Number.isFinite(c.init) ? c.init : null,
      anchored: c.anchored !== false,
      chips: (Array.isArray(c.chips) ? c.chips : [])
        .filter((ch) => ch && typeof ch.symbolId === 'string')
        .map((ch) => ({
          id: ch.id || crypto.randomUUID(),
          symbolId: ch.symbolId,
          value: Number.isFinite(ch.value) ? Math.max(0, Math.trunc(ch.value)) : 0,
        })),
    }));

    base.legend = (Array.isArray(raw.legend) ? raw.legend : []).map((l) => ({
      id: l.id || crypto.randomUUID(),
      symbolId: typeof l.symbolId === 'string' ? l.symbolId : null,
      note: typeof l.note === 'string' ? l.note : '',
    }));

    base.presets = (Array.isArray(raw.presets) ? raw.presets : []).map((p) => ({
      id: p.id || crypto.randomUUID(),
      name: typeof p.name === 'string' ? p.name : 'Untitled',
      legend: (Array.isArray(p.legend) ? p.legend : []).map((l) => ({
        symbolId: typeof l.symbolId === 'string' ? l.symbolId : null,
        note: typeof l.note === 'string' ? l.note : '',
      })),
    }));

    if (typeof raw.initSortDesc === 'boolean') base.initSortDesc = raw.initSortDesc;
    return base;
  }

  async function flush() {
    timer = null;
    const data = pending;
    pending = null;
    try {
      await window.api.saveData(data);
      onStatus('Saved');
    } catch (err) {
      console.error('save failed', err);
      onStatus('Save failed');
    }
  }

  return {
    onStatus(fn) { onStatus = fn; },

    async load() {
      return normalise(await window.api.loadData());
    },

    save(state) {
      pending = JSON.parse(JSON.stringify(state));
      onStatus('Saving…');
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, DEBOUNCE_MS);
    },

    /** Force any queued write out now (used on window close). */
    flushNow() {
      if (timer) { clearTimeout(timer); return flush(); }
      return Promise.resolve();
    },

    blankState,
  };
})();