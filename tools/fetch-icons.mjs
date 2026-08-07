/**
 * One-shot icon downloader.
 *
 *   node tools/fetch-icons.mjs
 *
 * Pulls two sets into assets/icons/ :
 *   limbus/    status effect PNGs from limbuscompany.wiki.gg (MediaWiki API)
 *   tabletop/  generic condition SVGs from github.com/game-icons/icons (CC BY 3.0)
 *
 * Safe to re-run: existing files are skipped unless --force is passed.
 * Nothing is uploaded anywhere; this only downloads.
 */

import { mkdir, writeFile, readdir, access } from 'node:fs/promises';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ICONS = join(ROOT, 'assets', 'icons');
const FORCE = process.argv.includes('--force');

const WIKI = 'https://limbuscompany.wiki.gg';
const UA = { 'User-Agent': 'DebuffTracker/1.0 (personal offline tool)' };

/* ------------------------------------------------------------------ utils */

async function exists(p) {
  try { await access(p); return true; } catch { return false; }
}

/**
 * Wiki titles allow characters Windows forbids in filenames (? : * " < > | /).
 * Map them out, then de-duplicate so two different wiki files can never collapse
 * onto one path.
 */
function safeFilename(title, taken) {
  const dot = title.lastIndexOf('.');
  const stem = dot > 0 ? title.slice(0, dot) : title;
  const ext = dot > 0 ? title.slice(dot) : '';

  let clean = stem
    .replace(/[<>:"/\\|?*]/g, '_')       // forbidden on Windows
    .replace(/[\x00-\x1f]/g, '')          // control chars
    .replace(/ /g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._ ]+$/g, '');      // no leading/trailing dots or spaces
  if (!clean) clean = 'icon';

  let name = clean + ext;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${clean}-${n}${ext}`;
  taken.add(name.toLowerCase());
  return name;
}

async function getJSON(url) {
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  return res.json();
}

async function download(url, dest) {
  if (!FORCE && await exists(dest)) return 'skipped';
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  await writeFile(dest, Buffer.from(await res.arrayBuffer()));
  return 'downloaded';
}

/* ------------------------------------------------------------------ limbus */

// Used when the Status Effects page can't be parsed. The API silently omits
// titles that don't exist, so speculative names cost nothing.
const LIMBUS_FALLBACK = [
  'Rupture', 'Bleed', 'Burn', 'Charge', 'Sinking', 'Tremor', 'Poise',
  'Fragile', 'Haste', 'Bind', 'Paralysis', 'Protection', 'Erosion',
  'Attack_Power_Up', 'Attack_Power_Down', 'Defense_Power_Up', 'Defense_Power_Down',
  'Damage_Up', 'Damage_Down', 'Slash_Power_Up', 'Pierce_Power_Up', 'Blunt_Power_Up',
  'Offense_Level_Up', 'Offense_Level_Down', 'Aggro', 'Ammo', 'Breath', 'Nails',
].map((n) => `${n}.png`);

/** Every image embedded in the Status Effects article — that *is* the icon set. */
async function limbusPageImages() {
  const url = `${WIKI}/api.php?action=parse&page=Status_Effects&prop=images&format=json&formatversion=2`;
  try {
    const data = await getJSON(url);
    const images = data?.parse?.images ?? [];
    return images.filter((f) => /\.(png|webp)$/i.test(f));
  } catch (err) {
    console.warn(`  ! could not parse Status_Effects page (${err.message})`);
    return [];
  }
}

/** Resolve filenames -> direct URLs. MediaWiki caps titles= at 50 per call. */
async function limbusFileInfo(filenames) {
  const out = [];
  for (let i = 0; i < filenames.length; i += 50) {
    const titles = filenames.slice(i, i + 50).map((f) => `File:${f}`).join('|');
    const url = `${WIKI}/api.php?action=query&format=json&formatversion=2`
      + `&prop=imageinfo&iiprop=url|size|mime&titles=${encodeURIComponent(titles)}`;
    const data = await getJSON(url);
    for (const page of data?.query?.pages ?? []) {
      const info = page.imageinfo?.[0];
      if (!info || page.missing) continue;
      out.push({
        name: page.title.replace(/^File:/, ''),
        url: info.url,
        width: info.width,
        height: info.height,
        mime: info.mime,
      });
    }
  }
  return out;
}

async function fetchLimbus() {
  const dir = join(ICONS, 'limbus');
  await mkdir(dir, { recursive: true });

  const fromPage = await limbusPageImages();
  const wanted = [...new Set([...fromPage, ...LIMBUS_FALLBACK])];
  console.log(`  ${fromPage.length} images on Status_Effects page, ${wanted.length} candidates total`);

  const files = await limbusFileInfo(wanted);

  // Status icons are square and small. This drops banners, logos and screenshots
  // that also live on the article.
  const icons = files.filter((f) =>
    f.mime === 'image/png' &&
    f.width <= 256 && f.height <= 256 &&
    Math.abs(f.width - f.height) <= 8);

  const taken = new Set();
  let ok = 0;
  for (const f of icons) {
    const dest = join(dir, safeFilename(f.name, taken));
    try {
      await download(f.url, dest);
      ok++;
    } catch (err) {
      console.warn(`  ! ${f.name}: ${err.message}`);
    }
  }
  console.log(`  -> ${ok} icons in assets/icons/limbus/`);
  return icons.map((f) => f.name);
}

/* ---------------------------------------------------------------- tabletop */

// Generic condition symbols. Matched against the real repo tree below, so a
// name that no longer exists is reported rather than silently 404ing.
const TABLETOP_WANTED = [
  'fire', 'water-drop', 'tear-tracks', 'skull-crossed-bones', 'poison-bottle',
  'leaf-swirl', 'lightning-branches', 'snowflake-1', 'frozen-body', 'stoned-skull',
  'sleepy', 'blindfold', 'silenced', 'bleeding-wound', 'heart-plus', 'broken-bone',
  'chains', 'spider-web', 'wingfoot', 'snail', 'shield', 'crossed-swords',
  'cursed-star', 'holy-symbol', 'burning-eye', 'hearts', 'star-swirl', 'acid',
];

async function fetchTabletop() {
  const dir = join(ICONS, 'tabletop');
  await mkdir(dir, { recursive: true });

  console.log('  resolving paths from the game-icons repo tree...');
  const tree = await getJSON(
    'https://api.github.com/repos/game-icons/icons/git/trees/master?recursive=1');
  const svgs = (tree.tree ?? [])
    .filter((n) => n.type === 'blob' && n.path.endsWith('.svg'))
    .map((n) => n.path);
  console.log(`  ${svgs.length} svgs in repo`);

  const artists = new Set();
  const missing = [];
  let ok = 0;

  for (const want of TABLETOP_WANTED) {
    const exact = svgs.find((p) => basename(p, '.svg') === want);
    const loose = exact ?? svgs.find((p) => basename(p, '.svg').includes(want));
    if (!loose) { missing.push(want); continue; }

    artists.add(loose.split('/')[0]);
    const dest = join(dir, `${basename(loose, '.svg')}.svg`);
    const raw = `https://raw.githubusercontent.com/game-icons/icons/master/${loose}`;
    try {
      await download(raw, dest);
      ok++;
    } catch (err) {
      console.warn(`  ! ${want}: ${err.message}`);
    }
  }

  if (missing.length) console.warn(`  ! no match for: ${missing.join(', ')}`);
  console.log(`  -> ${ok} icons in assets/icons/tabletop/`);
  return [...artists].sort();
}

/* ------------------------------------------------------------- attribution */

async function writeAttribution(artists) {
  const body = `# Icon attribution

## assets/icons/tabletop/

Icons from [game-icons.net](https://game-icons.net), licensed
**[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)**.

Icons made by ${artists.map((a) => `**${a}**`).join(', ') || '(none downloaded)'}.
Available on https://game-icons.net

Some icons have been recoloured via CSS at display time; the source SVGs are unmodified.

## assets/icons/limbus/

Status effect icons from *Limbus Company*, downloaded from the
[Limbus Company Wiki](https://limbuscompany.wiki.gg).
These are assets of **Project Moon** and remain their property. They are included here
only for personal, offline use in this tracker and are not redistributed.

## User-imported icons

Icons added through the app's **Import icon** button are copied into the app's user-data
folder, not this directory, and are not covered by the licences above.
`;
  await writeFile(join(ICONS, 'ATTRIBUTION.md'), body);
}

/* -------------------------------------------------------------------- main */

async function main() {
  await mkdir(ICONS, { recursive: true });

  console.log('Limbus Company status icons:');
  await fetchLimbus();

  console.log('\ngame-icons.net tabletop icons:');
  const artists = await fetchTabletop();

  await writeAttribution(artists);
  console.log('\nWrote assets/icons/ATTRIBUTION.md');

  for (const set of ['limbus', 'tabletop']) {
    const files = await readdir(join(ICONS, set)).catch(() => []);
    console.log(`${set}: ${files.length} files`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});