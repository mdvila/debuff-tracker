'use strict';

const { app, BrowserWindow, ipcMain, dialog, protocol, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');

const BUNDLED_ICONS = path.join(__dirname, 'assets', 'icons');
const ICON_SETS = ['limbus', 'tabletop'];
const SELFTEST = process.argv.includes('--selftest');
const IMAGE_EXT = new Set(['.png', '.svg', '.jpg', '.jpeg', '.webp', '.gif']);
const MIME = {
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

let userIconsDir;  // userData/icons  — icons the user imported
let dataFile;      // userData/data.json

// Pin the data folder name. Electron would otherwise derive it from productName
// once packaged, so the .exe and a `npm start` dev run would drift onto two
// separate boards. Must be set before the app is ready.
app.setName('debuff-tracker');

/* --------------------------------------------------------------- icon:// */

// Must happen before app is ready. `standard` makes icon://set/file parse with a
// host + path; supportFetchAPI lets protocol.handle serve it to <img>.
protocol.registerSchemesAsPrivileged([{
  scheme: 'icon',
  privileges: { standard: true, secure: true, supportFetchAPI: true },
}]);

/** Map an `icon://<set>/<file>` URL to a real path, refusing to escape its dir. */
function resolveIcon(rawUrl) {
  const { host, pathname } = new URL(rawUrl);
  const base = host === 'user' ? userIconsDir
    : ICON_SETS.includes(host) ? path.join(BUNDLED_ICONS, host)
      : null;
  if (!base) return null;

  const file = decodeURIComponent(pathname).replace(/^\/+/, '');
  const full = path.resolve(base, file);
  // path.relative is the traversal guard: anything outside `base` starts with '..'
  const rel = path.relative(base, full);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return full;
}

/* ----------------------------------------------------------------- icons */

/** Turn "Attack_Power_Up.png" into "Attack Power Up". */
function labelFor(file) {
  return path.basename(file, path.extname(file))
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function listDir(dir, set) {
  let names;
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];  // set not downloaded yet, or no imports made
  }
  return names
    .filter((n) => IMAGE_EXT.has(path.extname(n).toLowerCase()))
    .map((file) => ({
      id: `${set}/${file}`,
      set,
      file,
      label: labelFor(file),
      url: `icon://${set}/${encodeURIComponent(file)}`,
    }));
}

async function listIcons() {
  const sets = await Promise.all([
    ...ICON_SETS.map((set) => listDir(path.join(BUNDLED_ICONS, set), set)),
    listDir(userIconsDir, 'user'),
  ]);
  return sets.flat().sort((a, b) => a.label.localeCompare(b.label));
}

/** Copy a chosen image into userData/icons under a filesystem-safe unique name. */
async function importIcons() {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: 'Import icons',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Images', extensions: ['png', 'svg', 'jpg', 'jpeg', 'webp', 'gif'] }],
  });
  if (canceled || !filePaths.length) return [];

  await fs.mkdir(userIconsDir, { recursive: true });
  const added = [];

  for (const src of filePaths) {
    const ext = path.extname(src).toLowerCase();
    const stem = path.basename(src, path.extname(src))
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^[._]+|[._]+$/g, '') || 'icon';

    let file = stem + ext;
    for (let n = 2; ; n++) {
      try {
        await fs.access(path.join(userIconsDir, file));
        file = `${stem}-${n}${ext}`;
      } catch {
        break;  // name is free
      }
    }

    await fs.copyFile(src, path.join(userIconsDir, file));
    added.push({
      id: `user/${file}`,
      set: 'user',
      file,
      label: labelFor(file),
      url: `icon://user/${encodeURIComponent(file)}`,
    });
  }
  return added;
}

async function deleteUserIcon(id) {
  if (!id.startsWith('user/')) return false;
  const full = resolveIcon(`icon://user/${encodeURIComponent(id.slice(5))}`);
  if (!full) return false;
  await fs.rm(full, { force: true });
  return true;
}

/* ------------------------------------------------------------------ data */

async function loadData() {
  try {
    return JSON.parse(await fs.readFile(dataFile, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('data.json unreadable:', err.message);
    return null;  // renderer substitutes a fresh board
  }
}

// Temp-file + rename, so a crash mid-write can never leave a half-written board.
async function saveData(data) {
  const tmp = `${dataFile}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2));
  await fs.rename(tmp, dataFile);
  return true;
}

/* ---------------------------------------------------------------- window */

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 880,
    minHeight: 420,
    backgroundColor: '#14161c',
    title: 'Debuff Tracker',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // Surface renderer errors in the terminal — otherwise they're invisible
  // unless devtools happen to be open.
  win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    if (level >= 2) console.error(`[renderer] ${message} (${sourceId}:${line})`);
  });

  if (SELFTEST) require('./tools/selftest')(win, dataFile);

  // Keep stray links out of the app window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

app.whenReady().then(() => {
  // Keep the self-test off the real board, and always start it from empty —
  // otherwise a previous run's saved board leaks into this one.
  if (SELFTEST) {
    console.log('real userData would be:', app.getPath('userData'));
    app.setPath('userData', path.join(app.getPath('temp'), 'debuff-tracker-selftest'));
    require('node:fs').rmSync(path.join(app.getPath('userData'), 'data.json'), { force: true });
  }

  userIconsDir = path.join(app.getPath('userData'), 'icons');
  dataFile = path.join(app.getPath('userData'), 'data.json');

  // Read through fs rather than fetching a file:// URL — fs is asar-aware, so
  // this keeps working once the app is packaged into an .exe.
  protocol.handle('icon', async (req) => {
    const full = resolveIcon(req.url);
    if (!full) return new Response('Not found', { status: 404 });
    try {
      const body = await fs.readFile(full);
      const type = MIME[path.extname(full).toLowerCase()] || 'application/octet-stream';
      return new Response(body, { headers: { 'content-type': type } });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });

  ipcMain.handle('icons:list', listIcons);
  ipcMain.handle('icons:import', importIcons);
  ipcMain.handle('icons:delete', (_e, id) => deleteUserIcon(id));
  ipcMain.handle('data:load', loadData);
  ipcMain.handle('data:save', (_e, data) => saveData(data));
  ipcMain.handle('app:paths', () => ({
    userData: app.getPath('userData'),
    userIcons: userIconsDir,
  }));
  ipcMain.handle('app:reveal', (_e, target) => {
    shell.openPath(target === 'icons' ? userIconsDir : app.getPath('userData'));
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});