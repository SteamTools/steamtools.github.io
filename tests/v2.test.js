'use strict';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  computeNextStoredScheme,
  resolveEffectiveScheme,
  resolveMetaSchemeContent,
} from '../v2-src/src/lib/theme-logic.ts';
import {
  isFirstPartyFetchHost,
  shouldDropSentryEvent,
} from '../v2-src/src/lib/diag-filter.ts';
import {
  formatDurationAge,
  formatIsoDate,
  normalizeForSearch,
} from '../v2-src/src/lib/normalize.ts';
import {
  applyUserToCardRows,
  buildCardSetRows,
  buildCardsExportText,
  clearUserFromCardRows,
  computeLevelCurve,
  DEFAULT_VISIBLE_COLS,
  filterAndSortCardRows,
  lookupTargetLevel,
  matchPastedGames,
} from '../v2-src/src/lib/cards-logic.ts';
import {
  buildInventoryCsv,
  filterAndSortItems,
  netPriceAfterFee,
  normalizeInventoryItems,
} from '../v2-src/src/lib/itemvalue-logic.ts';
import {
  buildHashFilter,
  filterAndSortGallery,
  getBgFallbackImgUrl,
  getEmoteFallbackImgUrl,
  normalizeGalleryItems,
  parseHashFilter,
  resolveBgLightboxImageUrl,
} from '../v2-src/src/lib/gallery-logic.ts';
import {
  buildCorsBgProxyUrl,
  buildStoreZip,
  computeSliceRects,
  crc32,
  matchSteamProfileTheme,
  rankColorMatchedEmotes,
  rgbToSteamHls,
} from '../v2-src/src/lib/showcase-logic.ts';
import {
  computeIntersectedGames,
  decodeGameDataIntoMap,
  extractSteamIdentifier,
  formatPlaytime,
  parseOwnedAppsPayload,
  parsePlayersHash,
} from '../v2-src/src/lib/games-logic.ts';
import {
  decodeBase64ToBytes42,
  encodeBytes42ToBase64,
  exportMosaicText,
  extractRegionBytes42,
  flipGridHorizontal,
  flipGridVertical,
  floodFillGrid,
  generateMosaicFromRgba,
  paintCircle,
  paintLine,
  paintRect,
  parseImportedMosaic,
  parseManualEmoteInput,
  shiftGrid,
} from '../v2-src/src/lib/mosaticon-logic.ts';
import { parseRouteFromPathname } from '../v2-src/src/lib/route-logic.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

test('theme-logic follows dark-mode-toggle pin vs system revert rules', () => {
  // Start with OS = light, no override -> renders light
  assert.equal(resolveEffectiveScheme(null, false), 'light');
  assert.equal(resolveMetaSchemeContent(null), 'light dark');

  // 1. User toggles when OS is light -> pins dark
  const step1 = computeNextStoredScheme(null, false);
  assert.equal(step1, 'dark');
  assert.equal(resolveMetaSchemeContent(step1), 'dark');

  // 2. OS switches to dark while user pinned dark -> stays dark (kept in state)
  assert.equal(resolveEffectiveScheme(step1, true), 'dark');

  // 3. OS switches back to light while still pinned -> stays dark
  assert.equal(resolveEffectiveScheme(step1, false), 'dark');

  // 4. User toggles when OS is light -> target is light, matches OS -> clears override (null)
  const step4 = computeNextStoredScheme(step1, false);
  assert.equal(step4, null);
  assert.equal(resolveMetaSchemeContent(step4), 'light dark');

  // User toggles while OS is dark and stored was null -> pins light
  assert.equal(computeNextStoredScheme(null, true), 'light');
});

test('normalizeForSearch matches cards/normalize.js diacritic folding and date helpers', () => {
  assert.equal(normalizeForSearch('Æther Çč Éêèë Îïí Œ Öóõô Śš Üùú ß Ё'), 'aether cc eeee iii oe oooo ss uuu ss е');
  assert.equal(formatDurationAge(3720), '1h 2m');
  assert.equal(formatDurationAge(45), '45s');
  assert.equal(formatIsoDate(1700000000).length, 10);
});

test('cards-logic builds rows, applies user worth/diff math, sorts NaN last, and computes level curve', () => {
  const built = buildCardSetRows({
    time: 1700000000,
    data_median_age: 3600,
    game_count: 2,
    card_count: 10,
    emote_count: 4,
    bg_count: 4,
    sets: [
      {
        appid: '440',
        game: 'Team Fortress 2',
        true_count: 5,
        added: 1400000000,
        f2p: true,
        discount: '0.10',
        bprice: null,
        emotes_avg: '0.03',
        bgs_avg: '0.04',
        normal: { count: 5, price: '0.50', avg: '0.10', quantity: 100 },
        foil: { count: 5, price: '5.00', avg: '1.00', quantity: 10 },
      },
      {
        appid: '570',
        game: 'Dota 2',
        true_count: 8,
        added: 1450000000,
        f2p: false,
        discount: '0.20',
        bprice: '0.06',
        emotes_avg: '0.02',
        bgs_avg: '0.02',
        normal: { count: 8, price: '0.80', avg: '0.10', quantity: 80 },
        foil: null,
      },
    ],
  });

  assert.equal(built.rows.length, 3);
  assert.equal(built.nameToAppid['team fortress 2'], '440');

  const summary = applyUserToCardRows(
    built.rows,
    { '440': true },
    { '440': [5, 0] },
    { '440': [3, 2, 0, 0] },
  );
  assert.equal(summary.game_count, 1);
  assert.ok(Math.abs(summary.game_worth - 0.1) < 1e-9);
  assert.equal(summary.badge_count, 5);
  assert.ok(Math.abs(summary.badge_worth - 2.5) < 1e-9);
  assert.equal(summary.card_count, 3);
  assert.ok(Math.abs(summary.card_worth - 0.3 / 1.15) < 1e-9);
  assert.equal(summary.hasCompleteBadges, true);

  const tf2Normal = built.rows.find((r) => r.appid === '440' && !r.foil);
  assert.ok(tf2Normal);
  assert.ok(Math.abs(tf2Normal.price_diff - 0.3) < 1e-9);

  // NaN booster_eff / booster_avg sorts last in BOTH ascending and descending order
  const sortedAsc = filterAndSortCardRows(built.rows, {
    setType: { standard: true, foil: false },
    filters: {
      own_game: false, not_own_game: false, own_cards: false,
      hide_completed: false, hide_incompleted: false, hide_f2p: false, hide_nonf2p: false,
    },
    userLoaded: true,
    userData: { games: 3, cards: 3, badges: 3 },
    query: '',
    sortKey: 'booster_avg',
    sortDir: 'asc',
  });
  assert.equal(sortedAsc.map((r) => r.appid).join(','), '570,440');

  const sortedDesc = filterAndSortCardRows(built.rows, {
    setType: { standard: true, foil: false },
    filters: {
      own_game: false, not_own_game: false, own_cards: false,
      hide_completed: false, hide_incompleted: false, hide_f2p: false, hide_nonf2p: false,
    },
    userLoaded: true,
    userData: { games: 3, cards: 3, badges: 3 },
    query: '',
    sortKey: 'booster_avg',
    sortDir: 'desc',
  });
  assert.equal(sortedDesc.map((r) => r.appid).join(','), '570,440');

  // Greedy level curve
  clearUserFromCardRows(built.rows);
  const curve = computeLevelCurve(built.rows, 0);
  assert.ok(curve.maxLevel >= 1);
  const lvl1 = lookupTargetLevel(curve, 1);
  assert.ok(lvl1);
  assert.equal(lvl1.badges, 1);
  assert.ok(Math.abs(lvl1.cost - 0.5) < 1e-9);

  // Game list matcher & formula-safe CSV export
  const matched = matchPastedGames('Team Fortress 2\n570\nunknown', built.nameToAppid, built.appidToSet);
  assert.deepEqual(matched.appids, ['440', '570']);

  const formulaRows = buildCardSetRows({
    sets: [{
      appid: '999',
      game: '=CMD()',
      true_count: 5,
      added: 1700000000,
      f2p: false,
      discount: '0.10',
      bprice: null,
      emotes_avg: '0.01',
      bgs_avg: '0.01',
      normal: { count: 5, price: '0.50', avg: '0.10', quantity: 5 },
      foil: null,
    }],
  }).rows;
  const csv = buildCardsExportText(formulaRows, DEFAULT_VISIBLE_COLS, (n) => (Number.isFinite(n) ? n.toFixed(2) : 'N/A'), 'csv');
  assert.ok(csv.includes("'=CMD()"));
});

test('itemvalue-logic computes fee math, sorts rarity/quality, and escapes CSV formulas', () => {
  // 100 cents: steamFee = floor(100/11.5)=8, pubFee = floor(100/23)=4 -> 88 cents
  assert.equal(netPriceAfterFee(1.0), 0.88);
  // 3 cents minimum 1+1 fee -> 1 cent
  assert.equal(netPriceAfterFee(0.03), 0.01);

  const items = normalizeInventoryItems([
    { name: '=HYPERLINK("bad")', price: '1.00', count: 2, type: 'card', quality: 'Unique', rarity: 'Common', url: '753/1-card' },
    { name: 'Fancy Hat', price: '0.50', count: 1, type: 'hat', quality: 'Unusual', rarity: 'Covert', url: '440/hat' },
    { name: 'Cheap Emote', price: '0.10', count: 3, type: 'emoticon', url: '753/2-emote' },
  ]);

  const dupesFee = filterAndSortItems(items, {
    appidLoaded: '753',
    subtype: 'all',
    dupesOnly: true,
    useFee: true,
    useStackPrice: true,
    query: '',
    sortKey: 'price',
    sortDir: 'desc',
  });
  assert.equal(dupesFee.filtered.length, 2);
  assert.equal(dupesFee.totalCount, 5);

  const sortedQuality = filterAndSortItems(items, {
    appidLoaded: '440',
    subtype: 'all',
    dupesOnly: false,
    useFee: false,
    useStackPrice: false,
    query: '',
    sortKey: 'quality',
    sortDir: 'desc',
  });
  assert.equal(sortedQuality.filtered[0].name, 'Fancy Hat');

  const csv = buildInventoryCsv(dupesFee.filtered, true);
  assert.ok(csv.includes('"\'=HYPERLINK(""bad"")"'));
});

test('router parses all 7 root and legacy /v2/ subpaths cleanly', () => {
  assert.equal(parseRouteFromPathname('/'), 'hub');
  assert.equal(parseRouteFromPathname('/index.html'), 'hub');
  assert.equal(parseRouteFromPathname('/cards/'), 'cards');
  assert.equal(parseRouteFromPathname('/cards'), 'cards');
  assert.equal(parseRouteFromPathname('/emoticons/'), 'emoticons');
  assert.equal(parseRouteFromPathname('/emoticons'), 'emoticons');
  assert.equal(parseRouteFromPathname('/backgrounds/'), 'backgrounds');
  assert.equal(parseRouteFromPathname('/backgrounds/index.html'), 'backgrounds');
  assert.equal(parseRouteFromPathname('/games/'), 'games');
  assert.equal(parseRouteFromPathname('/mosaticon/'), 'mosaticon');
  assert.equal(parseRouteFromPathname('/itemvalue/'), 'itemvalue');
  assert.equal(parseRouteFromPathname('/itemvalue'), 'itemvalue');
  // Legacy /v2/ paths still parse cleanly
  assert.equal(parseRouteFromPathname('/v2/'), 'hub');
  assert.equal(parseRouteFromPathname('/v2/cards/'), 'cards');
  assert.equal(parseRouteFromPathname('/v2/itemvalue'), 'itemvalue');
});

test('gallery-logic normalizes v3 items, filters HLS/price/owned, and resolves lightbox URLs', () => {
  const items = normalizeGalleryItems(
    [
      { name: ':red:', game: 'Red Game', price: '0.15', url: '753/100-%3Ared%3A', hls: [10, 120, 220], pos: [0, 1, 2] },
      { name: ':blue:', game: 'Blue Game', price: '1.50', url: '753/200-%3Ablue%3A', hls: [170, 80, 190], pos: [1, 0, 0] },
    ],
    { '100': 1500000000, '200': 1700000000 },
    'emoticons',
  );
  assert.equal(items[0].appid, '100');
  assert.equal(items[0].date, 1500000000);
  assert.equal(items[0].ownedKey, 'red');

  const ownedSet = new Set(['blue']);
  const onlyOwned = filterAndSortGallery(items, {
    query: '',
    hueMin: 0,
    hueMax: 255,
    brightMin: 0,
    brightMax: 255,
    satMin: 0,
    satMax: 255,
    priceCentsMin: 0,
    priceCentsMax: 5000,
    ownedMode: 'owned',
    ownedSet,
    order: 'date',
    reversed: true,
  });
  assert.equal(onlyOwned.length, 1);
  assert.equal(onlyOwned[0].name, ':blue:');

  const redHue = filterAndSortGallery(items, {
    query: '',
    hueMin: 0,
    hueMax: 50,
    brightMin: 0,
    brightMax: 255,
    satMin: 0,
    satMax: 255,
    priceCentsMin: 0,
    priceCentsMax: 5000,
    ownedMode: 'all',
    ownedSet: new Set(),
    order: 'price',
    reversed: false,
  });
  assert.equal(redHue.length, 1);
  assert.equal(redHue[0].name, ':red:');

  assert.equal(parseHashFilter(buildHashFilter('space bg')), 'space bg');
  assert.equal(
    resolveBgLightboxImageUrl('abcHash123', 'https://econ.example', (u) => u),
    'https://econ.example/image/abcHash123',
  );

  const unpackedOnly = normalizeGalleryItems(
    [{ name: ':NewEmote:', game: 'New Game', price: '1.00', url: '753/999-%3ANewEmote%3A', hls: [10, 20, 30], img: 'hashImg1' }],
    {},
    'emoticons',
  );
  assert.equal(unpackedOnly[0].hasPos, false);
  assert.equal(getEmoteFallbackImgUrl(unpackedOnly[0], 'https://econ.example', false), 'https://econ.example/image/hashImg1/64fx64f');
  assert.equal(getEmoteFallbackImgUrl(unpackedOnly[0], 'https://econ.example', true), 'https://econ.example/image/hashImg1/18fx18f');
  assert.equal(getBgFallbackImgUrl(unpackedOnly[0], 'https://econ.example'), 'https://econ.example/image/hashImg1/256fx160f');

  const pointsShopBg = normalizeGalleryItems(
    [{
      name: 'Shop Only BG',
      game: 'Shop Game',
      price: null,
      url: '753/3569500-Shop%20Only%20BG',
      hls: [0, 0, 0],
      img: 'https://cdn.fastly.steamstatic.com/steamcommunity/public/images/items/3569500/shop.jpg',
    }],
    {},
    'backgrounds',
  );
  assert.equal(
    getBgFallbackImgUrl(pointsShopBg[0], 'https://econ.example'),
    'https://cdn.fastly.steamstatic.com/steamcommunity/public/images/items/3569500/shop.jpg',
  );
});

test('mosaticon parseManualEmoteInput handles single/multiple :emote: tokens and rejects SteamIDs/URLs', () => {
  assert.deepEqual(parseManualEmoteInput(':MindreadCat:'), ['MindreadCat']);
  assert.deepEqual(parseManualEmoteInput('  :foo: :bar:, :FOO: ːbazː '), ['foo', 'bar', 'baz']);
  assert.deepEqual(parseManualEmoteInput('76561197960287930'), []);
  assert.deepEqual(parseManualEmoteInput('https://steamcommunity.com/id/gabelogannewell'), []);
  assert.deepEqual(parseManualEmoteInput('gabelogannewell'), []);
  assert.deepEqual(parseManualEmoteInput(''), []);
});

test('games-logic decodes v2 bitmasks, computes intersection, and filters tri-state flags', () => {
  assert.equal(extractSteamIdentifier('https://steamcommunity.com/profiles/76561197960287930/'), '76561197960287930');
  assert.equal(extractSteamIdentifier('https://steamcommunity.com/id/gabelogannewell'), 'gabelogannewell');

  const metaMap = new Map();
  decodeGameDataIntoMap(
    {
      v: 2,
      flags: ['singleplayer', 'multiplayer', 'coop', 'windows'],
      apps: {
        '440': ['Team Fortress 2', 0b1010], // multiplayer + windows
        '620': ['Portal 2', 0b1101], // singleplayer + coop + windows
        '570': ['Dota 2', 0b1010],
      },
    },
    metaMap,
  );
  assert.ok(metaMap.get('620')?.flagSet.has('coop'));

  const ownedA = parseOwnedAppsPayload({ games: ['440', '620'], apps: { '999': 'Extra' } });
  const ownedB = parseOwnedAppsPayload({ games: [{ appid: 620 }, { appid: 570 }] });
  const ownedByPlayer = new Map([
    ['A', new Set(ownedA.appIds)],
    ['B', new Set(ownedB.appIds)],
  ]);
  const players = [
    { steamid: 'A', name: 'Alice', avatar: '', selected: true, privateProfile: false, loaded: true },
    { steamid: 'B', name: 'Bob', avatar: '', selected: true, privateProfile: false, loaded: true },
  ];

  const rows = computeIntersectedGames({
    selectedPlayers: players,
    ownedByPlayer,
    metaMap,
    fallbackNames: new Map(),
    minOwners: 2,
    query: '',
    flagStates: { coop: 1, multiplayer: -1 },
    sortCol: 'name',
    sortDir: 'asc',
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].appid, '620');

  // URL hash parsing & playtime formatting/filtering/sorting
  assert.deepEqual(
    parsePlayersHash('#76561197960287930,gabelogannewell,76561197960287930'),
    ['76561197960287930', 'gabelogannewell'],
  );
  assert.equal(formatPlaytime(0), '0h');
  assert.equal(formatPlaytime(45), '45m');
  assert.equal(formatPlaytime(90), '1.5h');
  assert.equal(formatPlaytime(720), '12h');

  const ptOwnedA = parseOwnedAppsPayload({
    games: [
      { appid: 440, playtime_forever: 0 },
      { appid: 620, playtime_forever: 120 },
    ],
  });
  const ptOwnedB = parseOwnedAppsPayload({
    games: [
      { appid: 440, playtime_forever: 0 },
      { appid: 620, playtime_forever: 60 },
    ],
  });
  assert.equal(ptOwnedA.playtimes.get('620'), 120);
  const ptOwnedByPlayer = new Map([
    ['A', new Set(ptOwnedA.appIds)],
    ['B', new Set(ptOwnedB.appIds)],
  ]);
  const playtimeByPlayer = new Map([
    ['A', ptOwnedA.playtimes],
    ['B', ptOwnedB.playtimes],
  ]);

  const unplayedRows = computeIntersectedGames({
    selectedPlayers: players,
    ownedByPlayer: ptOwnedByPlayer,
    playtimeByPlayer,
    metaMap,
    fallbackNames: new Map(),
    minOwners: 2,
    query: '',
    flagStates: {},
    playtimeFilter: 'unplayed',
    sortCol: 'name',
    sortDir: 'asc',
  });
  assert.deepEqual(unplayedRows.map((r) => r.appid), ['440']);

  const sortedByPlaytime = computeIntersectedGames({
    selectedPlayers: players,
    ownedByPlayer: ptOwnedByPlayer,
    playtimeByPlayer,
    metaMap,
    fallbackNames: new Map(),
    minOwners: 2,
    query: '',
    flagStates: {},
    playtimeFilter: 'all',
    sortCol: 'playtime',
    sortDir: 'desc',
  });
  assert.deepEqual(sortedByPlaytime.map((r) => r.appid), ['620', '440']);
  assert.equal(sortedByPlaytime[0].totalPlaytimeMin, 180);
});

test('mosaticon-logic encodes colors, matches blocks via KdTree, draws, flips, and roundtrips text', () => {
  const redRgba = new Uint8ClampedArray(4 * 4 * 4);
  const blueRgba = new Uint8ClampedArray(4 * 4 * 4);
  for (let i = 0; i < 16; i += 1) {
    redRgba[i * 4] = 240;
    redRgba[i * 4 + 1] = 20;
    redRgba[i * 4 + 2] = 20;
    redRgba[i * 4 + 3] = 255;

    blueRgba[i * 4] = 20;
    blueRgba[i * 4 + 1] = 40;
    blueRgba[i * 4 + 2] = 240;
    blueRgba[i * 4 + 3] = 255;
  }

  const redBytes = extractRegionBytes42(redRgba, 4, 0, 0, 4, 4);
  const blueBytes = extractRegionBytes42(blueRgba, 4, 0, 0, 4, 4);
  const b64 = encodeBytes42ToBase64(redBytes);
  assert.deepEqual(decodeBase64ToBytes42(b64), redBytes);

  const palette = [
    { name: 'red', displayName: ':red:', bytes: redBytes },
    { name: 'blue', displayName: ':blue:', bytes: blueBytes },
  ];

  const mosaic = generateMosaicFromRgba({
    rgba: blueRgba,
    imgWidth: 4,
    imgHeight: 4,
    cols: 2,
    rows: 2,
    palette,
    quality: 2,
    mode: 'lab',
  });
  assert.deepEqual(mosaic, [':blue:', ':blue:', ':blue:', ':blue:']);

  const lined = paintLine(['', '', '', '', '', '', '', '', ''], 3, 3, 0, 0, 2, 2, ':red:');
  assert.equal(lined[0], ':red:');
  assert.equal(lined[4], ':red:');
  assert.equal(lined[8], ':red:');

  const rected = paintRect(new Array(9).fill(''), 3, 3, 0, 0, 2, 2, ':red:', false);
  assert.equal(rected[4], '');
  const filled = floodFillGrid(rected, 3, 3, 1, 1, ':blue:');
  assert.equal(filled[4], ':blue:');

  const circled = paintCircle(new Array(25).fill(''), 5, 5, 0, 0, 4, 4, ':red:', true);
  assert.equal(circled[12], ':red:');

  const shifted = shiftGrid(['A', '', '', ''], 2, 2, 1, 1);
  assert.deepEqual(shifted, ['', '', '', 'A']);
  assert.deepEqual(flipGridHorizontal(['A', 'B', 'C', 'D'], 2, 2), ['B', 'A', 'D', 'C']);
  assert.deepEqual(flipGridVertical(['A', 'B', 'C', 'D'], 2, 2), ['C', 'D', 'A', 'B']);

  const txt = exportMosaicText([':a:', '', ':b:', ':c:'], 2, 2, ':blank:');
  assert.equal(txt, ':a::blank:\n:b::c:');
  const imported = parseImportedMosaic('ːaːːbː\n:c::d:');
  assert.equal(imported.width, 2);
  assert.equal(imported.height, 2);
  assert.deepEqual(imported.cells, [':a:', ':b:', ':c:', ':d:']);
});

test('built root HTML entrypoints & assets preserve theme FOUC guard, indexability, shared UMD bridges, and compact size', () => {
  const routes = [
    ['index.html', 'hub'],
    ['cards/index.html', 'cards'],
    ['emoticons/index.html', 'emoticons'],
    ['backgrounds/index.html', 'backgrounds'],
    ['games/index.html', 'games'],
    ['mosaticon/index.html', 'mosaticon'],
    ['itemvalue/index.html', 'itemvalue'],
  ];

  for (const [relPath, routeName] of routes) {
    const html = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
    assert.ok(html.includes('<meta name="color-scheme" content="light dark">'), `${relPath} missing color-scheme meta`);
    assert.ok(html.includes('localStorage.getItem("color-scheme")'), `${relPath} missing FOUC inline script`);
    assert.ok(!html.includes('noindex'), `${relPath} should be indexable at root`);
    assert.ok(html.includes(`data-initial-route="${routeName}"`), `${relPath} missing data-initial-route`);
    assert.ok(html.includes('src="/js/steamtools-config.js'), `${relPath} missing shared config script`);
    assert.ok(html.includes('src="/js/import-worker.js'), `${relPath} missing import worker script`);
    assert.ok(html.includes('src="/js/steamtools-import.js'), `${relPath} missing shared import script`);
    assert.ok(html.includes('href="/css/steamtools-import.css'), `${relPath} missing shared import css`);
    assert.ok(!html.includes('statcounter.com'), `${relPath} should not load StatCounter`);
  }

  const assetDir = path.join(REPO_ROOT, 'assets');
  const assets = fs.readdirSync(assetDir);
  assert.equal(
    assets.filter((f) => f.endsWith('.map')).length,
    0,
    'No .map files may be publicly shipped in assets/',
  );
  assert.equal(
    assets.filter((f) => /sentry/i.test(f)).length,
    0,
    'No asset filename in assets/ may contain "sentry"',
  );

  const hubSvelte = fs.readFileSync(
    path.join(REPO_ROOT, 'v2-src', 'src', 'views', 'HubView.svelte'),
    'utf8',
  );
  const appShellSvelte = fs.readFileSync(
    path.join(REPO_ROOT, 'v2-src', 'src', 'components', 'AppShell.svelte'),
    'utf8',
  );
  assert.ok(
    !hubSvelte.includes('steamcommunity.com/groups/steam_tools') &&
      !appShellSvelte.includes('steamcommunity.com/groups/steam_tools'),
    'Hub/AppShell footer should not include the legacy Feedback link',
  );
  assert.ok(
    !hubSvelte.includes('steamcustomizer.com') && !hubSvelte.includes('steamsignature.com'),
    'HubView.svelte should not list defunct/non-reciprocal affiliate links',
  );

  const childrenIdx = appShellSvelte.indexOf('{@render children()}');
  const lb1WrapIdx = appShellSvelte.indexOf('<div class="st-ad-lb1-wrap">');
  const lb1Idx = appShellSvelte.indexOf('<div id="nn_lb1" class="st-ad-lb1"></div>');
  const hubIfIdx = appShellSvelte.indexOf('{#if isHub}');
  const footerIdx = appShellSvelte.indexOf('<footer class="st-footer">');
  assert.ok(
    childrenIdx !== -1 &&
      lb1WrapIdx > childrenIdx &&
      lb1Idx > lb1WrapIdx &&
      hubIfIdx > lb1Idx &&
      footerIdx > hubIfIdx,
    'AppShell.svelte must place persistent .st-ad-lb1-wrap/#nn_lb1 after {@render children()} and outside {#if isHub} before .st-footer',
  );

  const v1IndexHtml = fs.readFileSync(path.join(REPO_ROOT, 'v1', 'index.html'), 'utf8');
  for (const [label, content] of [
    ['v1/index.html', v1IndexHtml],
    ['AppShell.svelte', appShellSvelte],
  ]) {
    assert.ok(
      !content.includes('steamcustomizer.com') && !content.includes('steamsignature.com'),
      `${label} should not list defunct/non-reciprocal affiliate links`,
    );
    assert.ok(
      content.includes('https://steamladder.com/') && content.includes('https://twitch.center'),
      `${label} should retain SteamLadder and TwitchCenter affiliates`,
    );
  }

  const appCss = fs.readFileSync(
    path.join(REPO_ROOT, 'v2-src', 'src', 'styles', 'app.css'),
    'utf8',
  );
  assert.match(
    appCss,
    /\.st-topbar\s*\{[^}]*position:\s*relative;[^}]*z-index:\s*20;/s,
    '.st-topbar must establish a z-index: 20 stacking context above ad skins',
  );
  assert.match(
    appCss,
    /\.st-sheet\s*\{[^}]*position:\s*relative;[^}]*z-index:\s*20;/s,
    '.st-sheet must establish a z-index: 20 stacking context above ad skins',
  );
  assert.match(
    appCss,
    /#celtra-skin-container-background\s*\{[^}]*z-index:\s*0\s*!important;/s,
    '#celtra-skin-container-background must stay behind the sheet',
  );
  assert.ok(
    appCss.includes('#nn_skinl') && appCss.includes('#nn_skinr'),
    'app.css should style #nn_skinl and #nn_skinr skin slots',
  );
  assert.ok(
    appCss.includes('.st-ad-lb1-wrap') &&
      appCss.includes('max-width: calc(50% - 636px)') &&
      appCss.includes('iframe[width="301"]') &&
      appCss.includes('iframe[width="250"]') &&
      appCss.includes(':not([id^="sp_message"])'),
    'app.css must include generalized ad-sandbox wrappers, geometric side-skin clamps, all slot width breakpoints, and GDPR modal preservation',
  );
  assert.match(
    appCss,
    /iframe\s*\{\s*color-scheme:\s*light;\s*\}/s,
    'app.css must set color-scheme: light on iframes so transparent ad frames do not get an opaque white dark-mode canvas',
  );
  assert.match(
    appCss,
    /\.st-sheet\s+#nn_lb1\.st-ad-lb1\s*\{[^}]*margin-block-start:\s*0\s*!important;/s,
    'app.css must neutralize injected div#nn_lb1 top margins inside .st-sheet',
  );
  assert.ok(
    appCss.includes('.jpx-wp-wrapper') && appCss.includes('#jpx-wp-front-container'),
    'app.css must guard layout and skin slots when JustPremium/GumGum wallpaper wrappers are active',
  );

  const jsFiles = assets.filter((f) => f.endsWith('.js'));
  const nonSentryJsBytes = jsFiles
    .filter((f) => !f.startsWith('diag-') && !f.startsWith('feedback-modal-'))
    .reduce((acc, f) => acc + fs.statSync(path.join(assetDir, f)).size, 0);
  const jsBytes = jsFiles
    .reduce((acc, f) => acc + fs.statSync(path.join(assetDir, f)).size, 0);
  const cssBytes = assets
    .filter((f) => f.endsWith('.css'))
    .reduce((acc, f) => acc + fs.statSync(path.join(assetDir, f)).size, 0);

  assert.ok(
    nonSentryJsBytes > 0 && nonSentryJsBytes < 360_000,
    `Expected compact app JS assets <360KB, got ${nonSentryJsBytes}`,
  );
  assert.ok(jsBytes > 0 && jsBytes < 550_000, `Expected compact total split JS assets <550KB, got ${jsBytes}`);
  assert.ok(cssBytes > 0 && cssBytes < 80_000, `Expected compact CSS assets <80KB, got ${cssBytes}`);
});

test('telemetry-worker /e tunnel validates Origin/DSN, strips PII headers, and preserves binary PNG bytes', async () => {
  const { default: worker } = await import('../v2-src/workers/telemetry-worker.mjs');
  const expectedDsn =
    'https://b68144c98d912ae0bab8f38b6719be4d@o4512471924408320.ingest.us.sentry.io/4512471951343616';
  const expectedUpstreamUrl =
    'https://o4512471924408320.ingest.us.sentry.io/api/4512471951343616/envelope/?sentry_version=7&sentry_key=b68144c98d912ae0bab8f38b6719be4d';

  let upstreamCalls = 0;
  let capturedRequest = null;
  const mockEnv = {
    _fetchImpl: async (url, init) => {
      upstreamCalls += 1;
      capturedRequest = { url, init };
      return new Response('{"id":"abc"}', {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'X-Sentry-Rate-Limits': '60:error:project',
        },
      });
    },
  };

  // 1. Disallowed Origin -> 403
  const badOriginRes = await worker.fetch(
    new Request('https://steam.tools/e', {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
      body: `{"dsn":"${expectedDsn}"}\n`,
    }),
    mockEnv,
  );
  assert.equal(badOriginRes.status, 403);
  assert.equal(upstreamCalls, 0);

  // 2. Unauthorized DSN -> 403 without calling upstream
  const badDsnRes = await worker.fetch(
    new Request('https://steam.tools/e', {
      method: 'POST',
      headers: { Origin: 'https://steam.tools' },
      body: '{"dsn":"https://attacker@o1.ingest.sentry.io/999"}\n',
    }),
    mockEnv,
  );
  assert.equal(badDsnRes.status, 403);
  assert.equal(upstreamCalls, 0);

  // 3. Non-JSON envelope line 1 -> 400
  const badJsonRes = await worker.fetch(
    new Request('https://steam.tools/e', {
      method: 'POST',
      headers: { Origin: 'https://steam.tools' },
      body: 'not-json\n',
    }),
    mockEnv,
  );
  assert.equal(badJsonRes.status, 400);
  assert.equal(upstreamCalls, 0);

  // 4. Valid envelope with binary PNG payload preserves raw bytes and strips cookie/IP headers
  const enc = new TextEncoder();
  const headerPart = enc.encode(
    `{"dsn":"${expectedDsn}"}\n{"type":"attachment","length":12,"filename":"screenshot.png"}\n`,
  );
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xd8, 0x00, 0xfe]);
  const fullPayload = new Uint8Array(headerPart.length + pngBytes.length);
  fullPayload.set(headerPart, 0);
  fullPayload.set(pngBytes, headerPart.length);

  const okRes = await worker.fetch(
    new Request('https://www.steam.tools/e', {
      method: 'POST',
      headers: {
        Origin: 'https://www.steam.tools',
        Cookie: 'st_session=secret',
        'CF-Connecting-IP': '203.0.113.42',
        'User-Agent': 'SteamToolsTest/1.0',
      },
      body: fullPayload,
    }),
    mockEnv,
  );
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get('x-sentry-rate-limits'), '60:error:project');
  assert.equal(upstreamCalls, 1);
  assert.equal(capturedRequest.url, expectedUpstreamUrl);
  assert.equal(capturedRequest.init.headers.get('cookie'), null);
  assert.equal(capturedRequest.init.headers.get('cf-connecting-ip'), null);
  assert.equal(capturedRequest.init.headers.get('user-agent'), 'SteamToolsTest/1.0');
  assert.deepEqual(new Uint8Array(capturedRequest.init.body), fullPayload);
});

test('Sentry beforeSend filter drops ad/extension/translate noise while keeping first-party errors', () => {
  assert.equal(isFirstPartyFetchHost('api.steam.tools'), true);
  assert.equal(isFirstPartyFetchHost('cdn.steam.tools'), true);
  assert.equal(isFirstPartyFetchHost('steamcommunity.com'), true);
  assert.equal(isFirstPartyFetchHost('shared.fastly.steamstatic.com'), true);
  assert.equal(isFirstPartyFetchHost('localhost:4173'), true);
  assert.equal(isFirstPartyFetchHost('ads.example.net'), false);
  assert.equal(isFirstPartyFetchHost('tracker.example.com'), false);

  // 1. Third-party ad fetch rejection masked by Sentry fetch Proxy in diag-client-*.js
  assert.equal(
    shouldDropSentryEvent({
      exception: {
        values: [
          {
            type: 'TypeError',
            value: 'Failed to fetch (bidder.example-ads.com)',
            stacktrace: {
              frames: [
                { filename: 'https://ad-sdk.example.com/prebid.js' },
                { filename: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/content.js' },
                { filename: 'https://steam.tools/v2/assets/diag-client-ABC123.js' },
              ],
            },
          },
        ],
      },
    }),
    true,
  );

  // 2. Eval/<anonymous> ad collector rejection with __sentry_fetch_url_host__ on originalException
  assert.equal(
    shouldDropSentryEvent(
      {
        exception: {
          values: [
            {
              type: 'TypeError',
              value: 'Failed to fetch',
              stacktrace: {
                frames: [
                  { filename: '<anonymous>' },
                  { filename: 'https://steam.tools/v2/assets/diag-client-ABC123.js' },
                ],
              },
            },
          ],
        },
      },
      { originalException: { __sentry_fetch_url_host__: 'collector.example-ads.com' } },
    ),
    true,
  );

  // 3. Browser-injected script (e.g. Chrome Translate) credited to bare document URL /v2/
  assert.equal(
    shouldDropSentryEvent({
      exception: {
        values: [
          {
            type: 'Error',
            value: 'SyntheticTranslateErr',
            stacktrace: {
              frames: [
                { filename: 'https://steam.tools/v2/', function: 'zi' },
                { filename: 'https://steam.tools/v2/' },
              ],
            },
          },
        ],
      },
    }),
    true,
  );

  // 4. Genuine SteamTools v2 bundle error (even if an extension wrapped a lower frame)
  assert.equal(
    shouldDropSentryEvent({
      exception: {
        values: [
          {
            type: 'TypeError',
            value: 'Cannot read properties of undefined',
            stacktrace: {
              frames: [
                { filename: 'https://steam.tools/v2/assets/ItemValueView-XYZ789.js' },
                { filename: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/content.js' },
                { filename: 'https://steam.tools/v2/assets/diag-client-ABC123.js' },
              ],
            },
          },
        ],
      },
    }),
    false,
  );

  // 5. Genuine shared /js/ script error
  assert.equal(
    shouldDropSentryEvent({
      exception: {
        values: [
          {
            type: 'Error',
            value: 'SteamTools import failure',
            stacktrace: {
              frames: [{ filename: 'https://steam.tools/js/steamtools-import.js' }],
            },
          },
        ],
      },
    }),
    false,
  );

  // 6. Genuine first-party fetch error targeting api.steam.tools from our bundle
  assert.equal(
    shouldDropSentryEvent({
      exception: {
        values: [
          {
            type: 'TypeError',
            value: 'Failed to fetch (api.steam.tools)',
            stacktrace: {
              frames: [
                { filename: 'https://steam.tools/v2/assets/ItemValueView-XYZ789.js' },
                { filename: 'https://steam.tools/v2/assets/diag-client-ABC123.js' },
              ],
            },
          },
        ],
      },
    }),
    false,
  );

  // 7. Non-error events (user feedback / transactions) are never dropped
  assert.equal(shouldDropSentryEvent({ type: 'feedback' }), false);
  assert.equal(shouldDropSentryEvent({ type: 'transaction' }), false);

  // 8. Browser extension runtime.sendMessage() errors (STEAM-TOOLS-V) are dropped
  assert.equal(
    shouldDropSentryEvent({
      exception: {
        values: [
          {
            type: 'Error',
            value: 'Invalid call to runtime.sendMessage(). Tab not found.',
          },
        ],
      },
    }),
    true,
  );

  // 9. First-party fetch intercepted by a browser extension (STEAM-TOOLS-T) is dropped
  assert.equal(
    shouldDropSentryEvent({
      exception: {
        values: [
          {
            type: 'TypeError',
            value: 'Failed to fetch (cdn.steam.tools)',
            stacktrace: {
              frames: [
                { filename: 'https://steam.tools/js/steamtools-import.js?v=20261121b' },
                { filename: 'chrome-extension://deopfbighgnpgfmhjeccdifdmhcjckoe/libs/requests.js' },
                { filename: 'https://steam.tools/assets/diag-client-ABC123.js' },
              ],
            },
          },
        ],
      },
    }),
    true,
  );
});

test('public root HTML pages include OpenGraph, canonical, and JSON-LD', () => {
  for (const rel of ['index.html', 'itemvalue/index.html', 'cards/index.html', 'games/index.html', 'showcase/index.html']) {
    const html = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.ok(html.includes('property="og:title"'), `${rel} missing og:title`);
    assert.ok(html.includes('property="og:image" content="https://steam.tools/img/og-card.png"'), `${rel} missing og:image`);
    assert.ok(html.includes('rel="canonical"'), `${rel} missing canonical`);
    assert.ok(html.includes('application/ld+json'), `${rel} missing JSON-LD`);
  }
});

test('showcase-logic computes exact Steam slice geometry, STORE ZIP, theme matching, and emote ranking', () => {
  const art = computeSliceRects(1920, 1080, 'artwork', 272, 506);
  assert.equal(art.profileOffsetX, 472);
  assert.equal(art.slices.length, 2);
  assert.equal(art.slices[0].width, 506);
  assert.equal(art.slices[1].width, 100);
  assert.equal(art.slices[1].srcX - art.slices[0].srcX, 514); // 506 + 8px gap

  const wk = computeSliceRects(1920, 1080, 'workshop', 272, 360);
  assert.equal(wk.slices.length, 5);

  const ss = computeSliceRects(1920, 1080, 'screenshot', 272, 440);
  assert.equal(ss.slices.length, 5);

  const narrow = computeSliceRects(800, 600, 'featured', 100, 300);
  assert.ok(narrow.warning.includes('narrow'));

  // Standard CRC32 test vector for "123456789" === 0xCBF43926
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);

  const zip = buildStoreZip([
    { name: 'hello.txt', data: new TextEncoder().encode('steam.tools') },
  ]);
  const dv = new DataView(zip.buffer);
  assert.equal(dv.getUint32(0, true), 0x04034b50); // PKZIP local header
  assert.equal(dv.getUint32(zip.length - 22, true), 0x06054b50); // PKZIP EOCD

  assert.equal(matchSteamProfileTheme([64, 26, 78]).id, 'cosmic');
  const hls = rgbToSteamHls(255, 0, 0);
  assert.equal(hls[0], 0);
  assert.equal(buildCorsBgProxyUrl('abc123'), 'https://emotes.steam.tools/bg/abc123');

  const ranked = rankColorMatchedEmotes(
    [10, 128, 220],
    [
      { name: 'blue', url: '1', hue: 170, brightness: 128, saturation: 220 },
      { name: 'red', url: '2', hue: 8, brightness: 130, saturation: 215 },
    ],
    2,
  );
  assert.equal(ranked[0].name, 'red');
});
