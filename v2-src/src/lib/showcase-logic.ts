import type { GalleryItem } from './gallery-logic.ts';

export type ShowcaseModeId = 'artwork' | 'featured' | 'workshop' | 'screenshot';
export type SliceFrameStyle = 'clean' | 'bevel' | 'brackets' | 'bottom-fade' | 'vignette';
export type OverlayGlowLevel = 'off' | 'subtle' | 'neon';
export type OverlayStrokeLevel = 'off' | 'crisp' | 'heavy';
export type DividerPattern = 'solid' | 'alternating' | 'trio';

export interface ShowcaseModeDef {
  id: ShowcaseModeId;
  label: string;
  shortLabel: string;
  description: string;
  defaultHeight: number;
  uploadUrl: string;
  consoleSnippet: string;
}

export interface SliceRect {
  id: string;
  label: string;
  filename: string;
  /** X coordinate in the source background image (px) */
  srcX: number;
  /** Y coordinate in the source background image (px) */
  srcY: number;
  /** X offset inside the showcase stage (px) */
  stageX: number;
  /** Y offset inside the showcase stage (px) */
  stageY: number;
  width: number;
  height: number;
}

export interface SteamProfileTheme {
  id: string;
  name: string;
  rgb: [number, number, number];
  hex: string;
  cardBg: string;
  accent: string;
  border: string;
}

export interface TextOverlayConfig {
  text: string;
  fontSize: number;
  color: string;
  glowColor: string;
  glowCustom: boolean;
  glowLevel: OverlayGlowLevel;
  strokeLevel: OverlayStrokeLevel;
  uppercase: boolean;
  yPercent: number; // 3..97 inside showcase height
  xPercent: number; // 3..97 across showcase width
  fontFamily: string;
}

export interface ShowcaseGeometryResult {
  profileOffsetX: number;
  stageXInBg: number;
  stageWidth: number;
  stageHeight: number;
  maxY: number;
  slices: SliceRect[];
  warning: string;
}

/** Steam profile layout constants (1920px standard full-size background). */
export const STEAM_PROFILE_GEOMETRY = {
  CONTENT_WIDTH: 976,
  LEFT_COL_OFFSET: 12,
  SHOWCASE_PAD_X: 10,
  SHOWCASE_WIDTH: 630,
  ARTWORK_MAIN_W: 506,
  ARTWORK_GAP: 8,
  ARTWORK_SIDE_W: 100,
  WORKSHOP_TILE_W: 122,
  WORKSHOP_GAP: 5,
  SCREENSHOT_SMALL_GAP: 6,
  MIN_CROP_HEIGHT: 120,
  STEAM_MAX_FILE_BYTES: 5 * 1024 * 1024, // 5 MB Steam artwork limit
} as const;

export const OVERLAY_FONT_PRESETS = [
  { id: 'sans', label: 'Bold Sans', stack: '"Segoe UI", Inter, system-ui, sans-serif' },
  { id: 'display', label: 'Condensed Display', stack: '"Oswald", Impact, "Arial Narrow", sans-serif' },
  { id: 'mono', label: 'Cyber Mono', stack: 'Consolas, ui-monospace, SFMono-Regular, monospace' },
  { id: 'serif', label: 'Classic Serif', stack: 'Georgia, "Times New Roman", serif' },
] as const;

export const Y_OFFSET_PRESETS = [
  { label: '1st Showcase (Top)', y: 272 },
  { label: '2nd Showcase', y: 496 },
  { label: '3rd Showcase', y: 720 },
] as const;

export const SHOWCASE_MODES: readonly ShowcaseModeDef[] = [
  {
    id: 'artwork',
    label: 'Artwork Showcase (506 + 100)',
    shortLabel: 'Artwork',
    description: 'Classic long artwork pair: 506px main + 100px side column.',
    defaultHeight: 506,
    uploadUrl: 'https://steamcommunity.com/sharedfiles/edititem/767/3/',
    consoleSnippet:
      '$J("#image_width").val(1000).attr("id", ""); $J("#image_height").val(1).attr("id", "");',
  },
  {
    id: 'featured',
    label: 'Featured Artwork (630px Wide)',
    shortLabel: 'Featured',
    description: 'Single full-width 630px featured artwork showcase.',
    defaultHeight: 460,
    uploadUrl: 'https://steamcommunity.com/sharedfiles/edititem/767/3/',
    consoleSnippet:
      '$J("#image_width").val(1000).attr("id", ""); $J("#image_height").val(1).attr("id", "");',
  },
  {
    id: 'workshop',
    label: 'Workshop Showcase (5 × 122px)',
    shortLabel: 'Workshop',
    description: 'Five 122px vertical strips spanning the 630px showcase width.',
    defaultHeight: 360,
    uploadUrl: 'https://steamcommunity.com/sharedfiles/edititem/767/3/',
    consoleSnippet:
      '$J("[name=consumer_app_id]").val(480); $J("[name=file_type]").val(0); $J("[name=visibility]").val(0);',
  },
  {
    id: 'screenshot',
    label: 'Screenshot Showcase (506 + 4×100)',
    shortLabel: 'Screenshots',
    description: 'Large 506px main screenshot + 4 stacked 100px side thumbnails.',
    defaultHeight: 440,
    uploadUrl: 'https://steamcommunity.com/sharedfiles/edititem/767/3/',
    consoleSnippet:
      '$J("#image_width").val(1000).attr("id", ""); $J("#image_height").val(1).attr("id", ""); $J("[name=file_type]").val(5);',
  },
];

export const STEAM_PROFILE_THEMES: readonly SteamProfileTheme[] = [
  {
    id: 'default',
    name: 'Default (Steam Blue)',
    rgb: [27, 40, 56],
    hex: '#1b2838',
    cardBg: 'rgba(22, 32, 45, 0.86)',
    accent: '#66c0f4',
    border: 'rgba(102, 192, 244, 0.28)',
  },
  {
    id: 'midnight',
    name: 'Midnight',
    rgb: [20, 26, 56],
    hex: '#141a38',
    cardBg: 'rgba(16, 20, 46, 0.88)',
    accent: '#7b8cff',
    border: 'rgba(123, 140, 255, 0.30)',
  },
  {
    id: 'summer',
    name: 'Summer',
    rgb: [74, 42, 24],
    hex: '#4a2a18',
    cardBg: 'rgba(56, 32, 18, 0.86)',
    accent: '#f5a65b',
    border: 'rgba(245, 166, 91, 0.32)',
  },
  {
    id: 'steel',
    name: 'Steel',
    rgb: [52, 60, 68],
    hex: '#343c44',
    cardBg: 'rgba(40, 46, 54, 0.88)',
    accent: '#b4c2cf',
    border: 'rgba(180, 194, 207, 0.28)',
  },
  {
    id: 'cosmic',
    name: 'Cosmic',
    rgb: [64, 26, 78],
    hex: '#401a4e',
    cardBg: 'rgba(48, 18, 62, 0.87)',
    accent: '#d58cff',
    border: 'rgba(213, 140, 255, 0.32)',
  },
  {
    id: 'darkmode',
    name: 'Dark Mode',
    rgb: [18, 18, 20],
    hex: '#121214',
    cardBg: 'rgba(14, 14, 16, 0.90)',
    accent: '#9aa4b2',
    border: 'rgba(255, 255, 255, 0.16)',
  },
];

export function computeSliceRects(
  bgWidth: number,
  bgHeight: number,
  mode: ShowcaseModeId,
  yOffset: number,
  cropHeight: number,
): ShowcaseGeometryResult {
  const g = STEAM_PROFILE_GEOMETRY;
  const safeW = Math.max(320, Math.round(Number(bgWidth) || 1920));
  const safeH = Math.max(g.MIN_CROP_HEIGHT, Math.round(Number(bgHeight) || 1080));

  const profileOffsetX = Math.round((safeW - g.CONTENT_WIDTH) / 2);
  const stageXInBg = Math.max(0, profileOffsetX + g.LEFT_COL_OFFSET + g.SHOWCASE_PAD_X);

  const h = Math.max(g.MIN_CROP_HEIGHT, Math.min(safeH, Math.round(cropHeight)));
  const maxY = Math.max(0, safeH - h);
  const clampedY = Math.max(0, Math.min(maxY, Math.round(yOffset)));

  let warning = '';
  if (safeW < g.CONTENT_WIDTH) {
    warning = `Background is narrow (${safeW}px < ${g.CONTENT_WIDTH}px). Steam will tile or letterbox it; slices may not align seamlessly.`;
  }

  const slices: SliceRect[] = [];
  let stageWidth: number = g.SHOWCASE_WIDTH;

  if (mode === 'artwork') {
    stageWidth = g.ARTWORK_MAIN_W + g.ARTWORK_GAP + g.ARTWORK_SIDE_W;
    slices.push(
      {
        id: 'main',
        label: 'Main (506px)',
        filename: `01_artwork_main_${g.ARTWORK_MAIN_W}x${h}.png`,
        srcX: stageXInBg,
        srcY: clampedY,
        stageX: 0,
        stageY: 0,
        width: g.ARTWORK_MAIN_W,
        height: h,
      },
      {
        id: 'side',
        label: 'Side (100px)',
        filename: `02_artwork_side_${g.ARTWORK_SIDE_W}x${h}.png`,
        srcX: stageXInBg + g.ARTWORK_MAIN_W + g.ARTWORK_GAP,
        srcY: clampedY,
        stageX: g.ARTWORK_MAIN_W + g.ARTWORK_GAP,
        stageY: 0,
        width: g.ARTWORK_SIDE_W,
        height: h,
      },
    );
  } else if (mode === 'featured') {
    stageWidth = g.SHOWCASE_WIDTH;
    slices.push({
      id: 'featured',
      label: 'Featured (630px)',
      filename: `01_featured_artwork_${g.SHOWCASE_WIDTH}x${h}.png`,
      srcX: stageXInBg,
      srcY: clampedY,
      stageX: 0,
      stageY: 0,
      width: g.SHOWCASE_WIDTH,
      height: h,
    });
  } else if (mode === 'workshop') {
    const count = 5;
    const tileW = g.WORKSHOP_TILE_W;
    const gap = g.WORKSHOP_GAP;
    stageWidth = count * tileW + (count - 1) * gap;
    for (let i = 0; i < count; i += 1) {
      const offset = i * (tileW + gap);
      slices.push({
        id: `wk-${i + 1}`,
        label: `Slot ${i + 1}`,
        filename: `0${i + 1}_workshop_slot${i + 1}_${tileW}x${h}.png`,
        srcX: stageXInBg + offset,
        srcY: clampedY,
        stageX: offset,
        stageY: 0,
        width: tileW,
        height: h,
      });
    }
  } else {
    // screenshot: 506px main + 4 stacked 100px side thumbnails
    stageWidth = g.ARTWORK_MAIN_W + g.ARTWORK_GAP + g.ARTWORK_SIDE_W;
    slices.push({
      id: 'ss-main',
      label: 'Main (506px)',
      filename: `01_screenshot_main_${g.ARTWORK_MAIN_W}x${h}.png`,
      srcX: stageXInBg,
      srcY: clampedY,
      stageX: 0,
      stageY: 0,
      width: g.ARTWORK_MAIN_W,
      height: h,
    });
    const gapY = g.SCREENSHOT_SMALL_GAP;
    const baseSmallH = Math.max(20, Math.floor((h - gapY * 3) / 4));
    for (let i = 0; i < 4; i += 1) {
      const sy = i * (baseSmallH + gapY);
      const tileH = i === 3 ? Math.max(20, h - sy) : baseSmallH;
      slices.push({
        id: `ss-side-${i + 1}`,
        label: `Side ${i + 1}`,
        filename: `0${i + 2}_screenshot_side${i + 1}_${g.ARTWORK_SIDE_W}x${tileH}.png`,
        srcX: stageXInBg + g.ARTWORK_MAIN_W + g.ARTWORK_GAP,
        srcY: clampedY + sy,
        stageX: g.ARTWORK_MAIN_W + g.ARTWORK_GAP,
        stageY: sy,
        width: g.ARTWORK_SIDE_W,
        height: tileH,
      });
    }
  }

  return {
    profileOffsetX,
    stageXInBg,
    stageWidth,
    stageHeight: h,
    maxY,
    slices,
    warning,
  };
}

/** Convert RGB (0..255) to SteamTools HLS (0..255 each) matching gallery-logic. */
export function rgbToSteamHls(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }
  return [Math.round(h * 255), Math.round(l * 255), Math.round(s * 255)];
}

/** Extract average RGB color from an RGBA pixel buffer (e.g. 32x32 downscaled crop). */
export function computeAverageRgb(rgba: Uint8ClampedArray): [number, number, number] {
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let count = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 16) continue;
    rSum += rgba[i];
    gSum += rgba[i + 1];
    bSum += rgba[i + 2];
    count += 1;
  }
  if (count === 0) return [27, 40, 56];
  return [Math.round(rSum / count), Math.round(gSum / count), Math.round(bSum / count)];
}

/** Pick the closest official Steam Profile Theme to a target RGB color. */
export function matchSteamProfileTheme(rgb: [number, number, number]): SteamProfileTheme {
  let best = STEAM_PROFILE_THEMES[0];
  let bestDist = Infinity;
  for (const theme of STEAM_PROFILE_THEMES) {
    const dr = rgb[0] - theme.rgb[0];
    const dg = rgb[1] - theme.rgb[1];
    const db = rgb[2] - theme.rgb[2];
    const dist = dr * dr + dg * dg + db * db;
    if (dist < bestDist) {
      bestDist = dist;
      best = theme;
    }
  }
  return best;
}

/** Rank emoticons from the 88k catalog by HLS color harmony with optional budget/owned/offset filters. */
export function rankColorMatchedEmotes(
  targetHls: [number, number, number],
  emotes: readonly GalleryItem[],
  limit = 16,
  opts?: {
    maxPriceUsd?: number;
    ownedSet?: Set<string>;
    offset?: number;
  },
): GalleryItem[] {
  const [th, tl, ts] = targetHls;
  const maxPrice = opts?.maxPriceUsd ?? 0;
  const ownedSet = opts?.ownedSet;
  const scored: Array<{ item: GalleryItem; dist: number }> = [];

  for (let i = 0; i < emotes.length; i += 1) {
    const e = emotes[i];
    if (ownedSet && !ownedSet.has(e.ownedKey) && !ownedSet.has(e.nameLower)) continue;
    if (maxPrice > 0 && (!Number.isFinite(e.priceUsd) || e.priceUsd <= 0 || e.priceUsd > maxPrice)) {
      continue;
    }
    if (ts > 35 && e.saturation < 25) continue;
    const rawDh = Math.abs(e.hue - th);
    const dh = Math.min(rawDh, 255 - rawDh);
    const dl = Math.abs(e.brightness - tl);
    const ds = Math.abs(e.saturation - ts);
    const dist = dh * 2.2 + dl * 0.8 + ds * 0.6;
    scored.push({ item: e, dist });
  }

  scored.sort((a, b) => a.dist - b.dist);
  const start = Math.max(0, opts?.offset ?? 0);
  const slice = scored.slice(start, start + limit);
  if (slice.length === 0 && start > 0) {
    return scored.slice(0, limit).map((s) => s.item);
  }
  return slice.map((s) => s.item);
}

/** Build a ready-to-paste Steam Info Box emoticon divider bar. */
export function buildEmoteDividerBar(
  emotes: readonly GalleryItem[],
  count = 14,
  pattern: DividerPattern = 'trio',
): { codes: string[]; text: string; items: GalleryItem[] } {
  const take = pattern === 'solid' ? 1 : pattern === 'alternating' ? 2 : 3;
  const usable = emotes.filter((e) => Boolean(e.name)).slice(0, take);
  if (usable.length === 0) return { codes: [], text: '', items: [] };
  const codes: string[] = [];
  const items: GalleryItem[] = [];
  for (let i = 0; i < count; i += 1) {
    const em = usable[i % usable.length];
    const raw = em.name.replace(/^:+|:+$/g, '');
    codes.push(`:${raw}:`);
    items.push(em);
  }
  return { codes, text: codes.join(''), items };
}

export function formatBytes(bytes: number): string {
  const b = Math.max(0, Math.round(Number(bytes) || 0));
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

/** Standard CRC32 table for pure-TS STORE ZIP builder. */
const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipEntryInput {
  name: string;
  data: Uint8Array;
}

function getDosDateTime(date = new Date()): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Zero-dependency PKZIP STORE (method 0) archive builder.
 * PNG/JPEG slices are already compressed, so STORE packs in <2ms with 0 bloat.
 */
export function buildStoreZip(entries: readonly ZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder();
  const { dosTime, dosDate } = getDosDateTime();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);
    const size = data.length;

    // Local File Header (30 bytes + name)
    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true); // signature
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 flag
    lv.setUint16(8, 0, true); // compression: STORE
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lfh.set(nameBytes, 30);

    localParts.push(lfh, data);

    // Central Directory Header (46 bytes + name)
    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);

    centralParts.push(cdh);
    offset += lfh.length + data.length;
  }

  let cdSize = 0;
  for (const part of centralParts) cdSize += part.length;

  // End of Central Directory (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + cdSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

export function buildUploadGuideText(opts: {
  bgName: string;
  modeDef: ShowcaseModeDef;
  themeName: string;
  slices: readonly SliceRect[];
}): string {
  const lines = [
    `Steam Showcase Upload Guide — generated by https://steam.tools/showcase/`,
    `======================================================================`,
    `Background: ${opts.bgName}`,
    `Mode: ${opts.modeDef.label}`,
    `Recommended Steam Profile Theme: ${opts.themeName}`,
    ``,
    `Files in this archive:`,
    ...opts.slices.map((s) => `  - ${s.filename} (${s.width}x${s.height}px)`),
    ``,
    `How to upload seamlessly to Steam (long artwork trick):`,
    `1. Open ${opts.modeDef.uploadUrl} in your desktop browser (signed into Steam).`,
    `2. Select one of the files above and enter a title FIRST.`,
    `3. Open DevTools Console (F12 -> Console tab) and paste:`,
    ``,
    `   ${opts.modeDef.consoleSnippet}`,
    ``,
    `4. Press Enter, check "I certify that I created this artwork", and click Save and Continue.`,
    `5. Repeat steps 1-4 for each slice in this ZIP.`,
    `6. Go to Steam -> Edit Profile -> Featured Showcase -> select "${opts.modeDef.shortLabel}" and pick your uploaded slices in order.`,
    `   (Tip: A thin 1px strip in Steam's picker preview is normal — it renders full-height on your profile!)`,
  ];
  return lines.join('\n') + '\n';
}

export function buildCorsBgProxyUrl(economyHash: string): string {
  const clean = String(economyHash || '').trim();
  if (!clean) return '';
  return `https://emotes.steam.tools/bg/${encodeURIComponent(clean)}`;
}
