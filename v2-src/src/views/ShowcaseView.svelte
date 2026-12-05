<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import {
    computeShardHex64,
    fetchCdnJson,
    getCfg,
    loadDataset,
  } from '../lib/bridge.ts';
  import { currencyStore } from '../lib/currency.svelte.ts';
  import {
    normalizeBgOwnedKey,
    normalizeEmoteOwnedKey,
    normalizeGalleryItems,
    type GalleryItem,
  } from '../lib/gallery-logic.ts';
  import {
    buildCorsBgProxyUrl,
    buildEmoteDividerBar,
    buildStoreZip,
    buildUploadGuideText,
    computeAverageRgb,
    computeSliceRects,
    formatBytes,
    matchSteamProfileTheme,
    OVERLAY_FONT_PRESETS,
    rankColorMatchedEmotes,
    rgbToSteamHls,
    SHOWCASE_MODES,
    STEAM_PROFILE_GEOMETRY,
    STEAM_PROFILE_THEMES,
    Y_OFFSET_PRESETS,
    type DividerPattern,
    type ShowcaseModeId,
    type SliceFrameStyle,
    type SliceRect,
    type SteamProfileTheme,
    type TextOverlayConfig,
    type ZipEntryInput,
  } from '../lib/showcase-logic.ts';

  const BG_IMAGE_SHARD_CACHE = new Map<string, Record<string, string>>();
  const BG_PAGE_STEP = 48;

  // Catalog state (shallow raw arrays to avoid Svelte proxy overhead on 155k items)
  let allBgs = $state.raw<GalleryItem[]>([]);
  let allEmotes = $state.raw<GalleryItem[]>([]);
  let ownedBgSet = $state<Set<string>>(new Set());
  let ownedEmoteSet = $state<Set<string>>(new Set());
  let loadingCatalog = $state(true);
  let loadingEmotes = $state(false);
  let emotesLoaded = $state(false);

  // Active background image state
  let activeBgName = $state('Loading background...');
  let activeBgSlug = $state('');
  let pendingBgSlug = $state('');
  let activeBgMarketUrl = $state('');
  let activeBgSrc = $state('');
  let activeBgImg = $state.raw<HTMLImageElement | null>(null);
  let bgWidth = $state(1920);
  let bgHeight = $state(1080);
  let loadingBgImage = $state(false);
  let bgError = $state('');
  let loadSeq = 0;
  let activeObjectUrl = '';

  // Cropper controls
  let mode = $state<ShowcaseModeId>('artwork');
  let yOffset = $state(272);
  let cropHeight = $state(506);
  let frameStyle = $state<SliceFrameStyle>('clean');
  let selectedThemeId = $state<string>('auto');
  let recommendedTheme = $state<SteamProfileTheme>(STEAM_PROFILE_THEMES[0]);
  let dominantHls = $state<[number, number, number]>([140, 80, 120]);
  let mockupName = $state('Steam User');

  // Optional gap-bridging text overlay
  let overlay = $state<TextOverlayConfig>({
    text: '',
    fontSize: 42,
    color: '#ffffff',
    glowColor: '#66c0f4',
    glowCustom: false,
    glowLevel: 'subtle',
    strokeLevel: 'crisp',
    uppercase: false,
    yPercent: 50,
    xPercent: 50,
    fontFamily: OVERLAY_FONT_PRESETS[0].stack,
  });

  // UI state
  let activeTab = $state<'bg' | 'crop' | 'style' | 'emotes'>('bg');
  let bgSearch = $state('');
  let bgMood = $state<'all' | 'dark' | 'vibrant' | 'budget' | 'owned'>('all');
  let bgVisibleLimit = $state(BG_PAGE_STEP);
  let emoteFilter = $state<'budget' | 'all' | 'owned'>('budget');
  let emoteOffset = $state(0);
  let dividerPattern = $state<DividerPattern>('trio');
  let exporting = $state(false);
  let copiedSnippet = $state(false);
  let copiedShare = $state(false);
  let copiedEmote = $state('');
  let dragStartY = 0;
  let dragStartOffset = 0;
  let isDragging = $state(false);
  let isFileDragOver = $state(false);

  // Live 1:1 preview seam alignment + file-size meter state
  let frameEl = $state<HTMLDivElement | null>(null);
  let stageCanvasEl = $state<HTMLCanvasElement | null>(null);
  let fileInputEl = $state<HTMLInputElement | null>(null);
  let previewBgSize = $state('cover');
  let previewBgPos = $state('center top');
  let sliceSizeMap = $state<Record<string, { bytes: number; ext: string }>>({});
  let sizeTimer: number | null = null;
  let hashTimer: number | null = null;
  let resizeObs: ResizeObserver | null = null;

  let modeDef = $derived(SHOWCASE_MODES.find((m) => m.id === mode) || SHOWCASE_MODES[0]);
  let activeTheme = $derived(
    selectedThemeId === 'auto'
      ? recommendedTheme
      : (STEAM_PROFILE_THEMES.find((t) => t.id === selectedThemeId) || recommendedTheme),
  );
  let effectiveGlowColor = $derived(overlay.glowCustom ? overlay.glowColor : activeTheme.accent);

  let geometry = $derived.by(() =>
    computeSliceRects(bgWidth, bgHeight, mode, yOffset, cropHeight),
  );

  // Full filtered list (no 48 cap, so match count and Surprise Me use the entire pool!)
  let allFilteredBgs = $derived.by(() => {
    const q = bgSearch.trim().toLowerCase();
    const out: GalleryItem[] = [];
    for (let i = 0; i < allBgs.length; i += 1) {
      const b = allBgs[i];
      if (bgMood === 'dark' && b.brightness > 55) continue;
      if (bgMood === 'vibrant' && b.saturation < 120) continue;
      if (bgMood === 'budget' && (!Number.isFinite(b.priceUsd) || b.priceUsd <= 0 || b.priceUsd > 0.15)) continue;
      if (bgMood === 'owned' && !ownedBgSet.has(b.ownedKey) && !ownedBgSet.has(b.nameLower)) continue;
      if (q && !b.nameLower.includes(q) && !b.gameLower.includes(q) && !b.appid.includes(q)) continue;
      out.push(b);
    }
    return out;
  });

  let visibleBgs = $derived(allFilteredBgs.slice(0, bgVisibleLimit));

  let matchedEmotes = $derived.by(() => {
    if (!emotesLoaded || allEmotes.length === 0) return [];
    return rankColorMatchedEmotes(dominantHls, allEmotes, 16, {
      maxPriceUsd: emoteFilter === 'budget' ? 0.10 : 0,
      ownedSet: emoteFilter === 'owned' ? ownedEmoteSet : undefined,
      offset: emoteOffset,
    });
  });

  let emoteDivider = $derived(buildEmoteDividerBar(matchedEmotes, 14, dividerPattern));

  function formatGalleryPrice(usd: number): string {
    return Number.isFinite(usd) && usd > 0 ? currencyStore.formatUsd(usd) : 'N/A';
  }

  function sanitizeFilename(raw: string): string {
    return (
      String(raw || 'showcase')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'showcase'
    );
  }

  function getBgFallbackThumbUrl(bg: GalleryItem): string {
    if (!bg.img) return '';
    if (bg.img.startsWith('http://') || bg.img.startsWith('https://')) return bg.img;
    const base = getCfg().STEAM_ECON_BASE.replace(/\/+$/, '');
    const withImage = base.endsWith('/image') ? base : `${base}/image`;
    return `${withImage}/${bg.img}/256fx160f`;
  }

  function updatePreviewBgAlignment() {
    if (!frameEl || !stageCanvasEl || !activeBgImg) {
      previewBgSize = 'cover';
      previewBgPos = 'center top';
      return;
    }
    const cw = stageCanvasEl.clientWidth;
    if (cw <= 0 || geometry.stageWidth <= 0) return;
    const scale = cw / geometry.stageWidth;
    const frameRect = frameEl.getBoundingClientRect();
    const canvasRect = stageCanvasEl.getBoundingClientRect();
    const canvasLeft = canvasRect.left - frameRect.left;
    const canvasTop = canvasRect.top - frameRect.top;
    const clampedY = Math.min(yOffset, geometry.maxY);

    previewBgSize = `${(bgWidth * scale).toFixed(2)}px auto`;
    previewBgPos = `${(canvasLeft - geometry.stageXInBg * scale).toFixed(2)}px ${(canvasTop - clampedY * scale).toFixed(2)}px`;
  }

  async function resolveBgEconomyHash(bg: GalleryItem): Promise<string> {
    if (bg.img && bg.img.length >= 32 && !bg.img.startsWith('http')) return bg.img;
    const shard = computeShardHex64(bg.url);
    let shardMap = BG_IMAGE_SHARD_CACHE.get(shard);
    if (!shardMap) {
      try {
        const doc = await fetchCdnJson(`data/bg_images/${shard}.json`);
        shardMap = (doc && typeof doc === 'object' ? doc : {}) as Record<string, string>;
        BG_IMAGE_SHARD_CACHE.set(shard, shardMap);
      } catch {
        shardMap = {};
      }
    }
    return shardMap[bg.url] || '';
  }

  function extractThemeAndHls(img: HTMLImageElement) {
    try {
      const c = document.createElement('canvas');
      c.width = 48;
      c.height = 27;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, 48, 27);
      const full = ctx.getImageData(0, 0, 48, 27).data;
      // Sample visible outer side gutters + showcase region rather than obscured center
      const sampled: number[] = [];
      for (let y = 0; y < 27; y += 1) {
        for (let x = 0; x < 48; x += 1) {
          const isGutter = x < 12 || x >= 36;
          const isShowcase = x >= 12 && x < 28 && y >= 6 && y < 21;
          if (!isGutter && !isShowcase) continue;
          const idx = (y * 48 + x) * 4;
          sampled.push(full[idx], full[idx + 1], full[idx + 2], full[idx + 3]);
        }
      }
      const avgRgb = computeAverageRgb(new Uint8ClampedArray(sampled));
      recommendedTheme = matchSteamProfileTheme(avgRgb);
      dominantHls = rgbToSteamHls(avgRgb[0], avgRgb[1], avgRgb[2]);
    } catch {
      // Fallback gracefully if image cannot be sampled
    }
  }

  async function loadImageIntoStage(
    srcUrl: string,
    label: string,
    slug: string,
    marketUrl = '',
    isBlob = false,
  ) {
    const seq = ++loadSeq;
    loadingBgImage = true;
    pendingBgSlug = slug;
    bgError = '';
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = 'anonymous';
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to load background image via CORS proxy.'));
        el.src = srcUrl;
      });
      if (seq !== loadSeq) {
        if (isBlob) URL.revokeObjectURL(srcUrl);
        return;
      }
      if (activeObjectUrl && activeObjectUrl !== srcUrl) {
        URL.revokeObjectURL(activeObjectUrl);
        activeObjectUrl = '';
      }
      if (isBlob) activeObjectUrl = srcUrl;

      activeBgImg = img;
      activeBgSrc = srcUrl;
      activeBgName = label;
      activeBgSlug = slug;
      activeBgMarketUrl = marketUrl;
      bgWidth = img.naturalWidth || 1920;
      bgHeight = img.naturalHeight || 1080;

      // Unified clamp: preserve cropHeight first, then clamp yOffset to bgHeight - cropHeight
      const nextH = Math.max(STEAM_PROFILE_GEOMETRY.MIN_CROP_HEIGHT, Math.min(bgHeight, cropHeight));
      cropHeight = nextH;
      yOffset = Math.max(0, Math.min(Math.max(0, bgHeight - nextH), yOffset));

      extractThemeAndHls(img);
      queueMicrotask(updatePreviewBgAlignment);
    } catch (err: any) {
      if (seq !== loadSeq) return;
      bgError = err?.message || 'Could not load background image.';
    } finally {
      if (seq === loadSeq) {
        loadingBgImage = false;
        pendingBgSlug = '';
      }
    }
  }

  async function selectCatalogBg(bg: GalleryItem) {
    const seq = loadSeq + 1;
    pendingBgSlug = bg.url;
    loadingBgImage = true;
    bgError = '';
    const hash = await resolveBgEconomyHash(bg);
    if (seq !== loadSeq + 1 && pendingBgSlug !== bg.url) return;
    if (!hash) {
      loadingBgImage = false;
      pendingBgSlug = '';
      bgError = `Could not resolve full-size image for "${bg.name}". Try another background.`;
      return;
    }
    const proxyUrl = buildCorsBgProxyUrl(hash);
    const marketUrl = `https://steamcommunity.com/market/listings/${bg.url}`;
    await loadImageIntoStage(proxyUrl, `${bg.name} (${bg.game})`, bg.url, marketUrl, false);
  }

  function pickRandomBg() {
    const pool = allFilteredBgs.length > 0 ? allFilteredBgs : allBgs;
    if (pool.length === 0) return;
    const picked = pool[Math.floor(Math.random() * pool.length)];
    void selectCatalogBg(picked);
  }

  function loadLocalFile(file: File | null | undefined) {
    if (!file || !file.type.startsWith('image/')) return;
    const objUrl = URL.createObjectURL(file);
    void loadImageIntoStage(objUrl, file.name, sanitizeFilename(file.name), '', true);
  }

  function handleFileUpload(ev: Event) {
    const input = ev.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    loadLocalFile(file);
    input.value = '';
  }

  function drawFrameDecoration(
    ctx: CanvasRenderingContext2D,
    slice: SliceRect,
    stageW: number,
    stageH: number,
    style: SliceFrameStyle,
    accent: string,
  ) {
    if (style === 'clean') return;
    const w = slice.width;
    const h = slice.height;
    ctx.save();
    if (style === 'bevel') {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.lineWidth = 2;
      ctx.strokeRect(1, 1, w - 2, h - 2);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.lineWidth = 1;
      ctx.strokeRect(2.5, 2.5, w - 5, h - 5);
    } else if (style === 'brackets') {
      // Outer stage corners only (never colliding across internal slice seams!)
      const len = Math.min(28, Math.floor(Math.min(w, h) * 0.35));
      const isLeft = slice.stageX === 0;
      const isRight = slice.stageX + w >= stageW - 1;
      const isTop = slice.stageY === 0;
      const isBottom = slice.stageY + h >= stageH - 1;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 3;
      ctx.beginPath();
      if (isLeft && isTop) {
        ctx.moveTo(4, 4 + len); ctx.lineTo(4, 4); ctx.lineTo(4 + len, 4);
      }
      if (isRight && isTop) {
        ctx.moveTo(w - 4 - len, 4); ctx.lineTo(w - 4, 4); ctx.lineTo(w - 4, 4 + len);
      }
      if (isLeft && isBottom) {
        ctx.moveTo(4, h - 4 - len); ctx.lineTo(4, h - 4); ctx.lineTo(4 + len, h - 4);
      }
      if (isRight && isBottom) {
        ctx.moveTo(w - 4 - len, h - 4); ctx.lineTo(w - 4, h - 4); ctx.lineTo(w - 4, h - 4 - len);
      }
      ctx.stroke();
    } else if (style === 'bottom-fade') {
      const grad = ctx.createLinearGradient(0, h * 0.7, 0, h);
      grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0.72)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, h * 0.7, w, h * 0.3);
    } else if (style === 'vignette') {
      // Global radial vignette centered on full showcase stage
      const cx = stageW / 2 - slice.stageX;
      const cy = stageH / 2 - slice.stageY;
      const rOuter = Math.hypot(stageW / 2, stageH / 2);
      const grad = ctx.createRadialGradient(cx, cy, rOuter * 0.35, cx, cy, rOuter);
      grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0.62)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();
  }

  function drawOverlayInSlice(
    ctx: CanvasRenderingContext2D,
    slice: SliceRect,
    stageW: number,
    stageH: number,
  ) {
    const rawTxt = overlay.text.trim();
    if (!rawTxt) return;
    const txt = overlay.uppercase ? rawTxt.toUpperCase() : rawTxt;
    ctx.save();
    ctx.font = `700 ${overlay.fontSize}px ${overlay.fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const globalX = (overlay.xPercent / 100) * stageW;
    const globalY = (overlay.yPercent / 100) * stageH;
    const localX = globalX - slice.stageX;
    const localY = globalY - slice.stageY;

    if (overlay.glowLevel !== 'off') {
      ctx.shadowColor = effectiveGlowColor;
      ctx.shadowBlur = overlay.glowLevel === 'neon' ? 18 : 8;
    }
    if (overlay.strokeLevel !== 'off') {
      const mult = overlay.strokeLevel === 'heavy' ? 0.14 : 0.07;
      ctx.lineWidth = Math.max(2, Math.round(overlay.fontSize * mult));
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
      ctx.strokeText(txt, localX, localY);
    }
    ctx.fillStyle = overlay.color;
    ctx.fillText(txt, localX, localY);
    ctx.restore();
  }

  function renderSliceToCanvas(slice: SliceRect, img: HTMLImageElement): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = slice.width;
    c.height = slice.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(
      img,
      slice.srcX,
      slice.srcY,
      slice.width,
      slice.height,
      0,
      0,
      slice.width,
      slice.height,
    );
    drawFrameDecoration(ctx, slice, geometry.stageWidth, geometry.stageHeight, frameStyle, activeTheme.accent);
    drawOverlayInSlice(ctx, slice, geometry.stageWidth, geometry.stageHeight);
    return c;
  }

  // Encode all slices consistently (if any slice exceeds 5 MB as PNG, encode ALL slices as matching JPEG to prevent seam color shift!)
  async function encodeSlicesConsistently(
    slices: readonly SliceRect[],
    img: HTMLImageElement,
  ): Promise<Array<{ slice: SliceRect; bytes: Uint8Array; ext: string; filename: string }>> {
    const canvases = slices.map((s) => ({ slice: s, canvas: renderSliceToCanvas(s, img) }));
    const pngBlobs = await Promise.all(
      canvases.map(({ canvas }) => new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'))),
    );
    const allPngFit = pngBlobs.every((b) => b && b.size <= STEAM_PROFILE_GEOMETRY.STEAM_MAX_FILE_BYTES);
    if (allPngFit) {
      return Promise.all(
        canvases.map(async ({ slice }, idx) => ({
          slice,
          bytes: new Uint8Array(await pngBlobs[idx]!.arrayBuffer()),
          ext: 'png',
          filename: slice.filename,
        })),
      );
    }

    for (const q of [0.94, 0.88, 0.80, 0.72]) {
      const jpgBlobs = await Promise.all(
        canvases.map(({ canvas }) => new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', q))),
      );
      if (jpgBlobs.every((b) => b && b.size <= STEAM_PROFILE_GEOMETRY.STEAM_MAX_FILE_BYTES) || q === 0.72) {
        return Promise.all(
          canvases.map(async ({ slice }, idx) => ({
            slice,
            bytes: new Uint8Array(await jpgBlobs[idx]!.arrayBuffer()),
            ext: 'jpg',
            filename: slice.filename.replace(/\.png$/, '.jpg'),
          })),
        );
      }
    }
    return [];
  }

  function scheduleSizeEstimate() {
    if (typeof window === 'undefined' || !activeBgImg || isDragging) return;
    if (sizeTimer !== null) window.clearTimeout(sizeTimer);
    sizeTimer = window.setTimeout(async () => {
      if (!activeBgImg) return;
      try {
        const encoded = await encodeSlicesConsistently(geometry.slices, activeBgImg);
        const nextMap: Record<string, { bytes: number; ext: string }> = {};
        for (const item of encoded) {
          nextMap[item.slice.id] = { bytes: item.bytes.length, ext: item.ext };
        }
        sliceSizeMap = nextMap;
      } catch {
        // Ignore estimate error
      }
    }, 240);
  }

  // Re-render live showcase preview canvas whenever image/geometry/style/overlay changes
  $effect(() => {
    const canvas = stageCanvasEl;
    const img = activeBgImg;
    const geo = geometry;
    void frameStyle;
    void activeTheme;
    void effectiveGlowColor;
    void overlay.text;
    void overlay.fontSize;
    void overlay.fontFamily;
    void overlay.color;
    void overlay.glowLevel;
    void overlay.strokeLevel;
    void overlay.uppercase;
    void overlay.xPercent;
    void overlay.yPercent;

    if (!canvas || !img) return;
    canvas.width = geo.stageWidth;
    canvas.height = geo.stageHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const slice of geo.slices) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(slice.stageX, slice.stageY, slice.width, slice.height);
      ctx.clip();
      ctx.drawImage(
        img,
        slice.srcX,
        slice.srcY,
        slice.width,
        slice.height,
        slice.stageX,
        slice.stageY,
        slice.width,
        slice.height,
      );
      ctx.translate(slice.stageX, slice.stageY);
      drawFrameDecoration(ctx, slice, geo.stageWidth, geo.stageHeight, frameStyle, activeTheme.accent);
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.rect(slice.stageX, slice.stageY, slice.width, slice.height);
      ctx.clip();
      ctx.translate(slice.stageX, slice.stageY);
      drawOverlayInSlice(ctx, slice, geo.stageWidth, geo.stageHeight);
      ctx.restore();
    }

    queueMicrotask(updatePreviewBgAlignment);
    scheduleSizeEstimate();
  });

  // Reset pagination when search or mood changes
  $effect(() => {
    void bgSearch;
    void bgMood;
    bgVisibleLimit = BG_PAGE_STEP;
  });

  // Debounced URL hash sync whenever state changes
  $effect(() => {
    const slug = activeBgSlug;
    void mode;
    void yOffset;
    void cropHeight;
    void frameStyle;
    void selectedThemeId;
    void overlay.text;
    if (typeof window === 'undefined' || !slug.startsWith('753/')) return;
    if (hashTimer !== null) window.clearTimeout(hashTimer);
    hashTimer = window.setTimeout(() => syncHash(slug), 250);
  });

  function triggerBlobDownload(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  async function downloadAllZip() {
    if (!activeBgImg || exporting) return;
    exporting = true;
    try {
      if (overlay.text.trim() && typeof document !== 'undefined' && document.fonts?.load) {
        await document.fonts.load(`700 ${overlay.fontSize}px ${overlay.fontFamily}`).catch(() => {});
      }
      const encoded = await encodeSlicesConsistently(geometry.slices, activeBgImg);
      const entries: ZipEntryInput[] = encoded.map((e) => ({ name: e.filename, data: e.bytes }));
      const finalSlices = encoded.map((e) => ({ ...e.slice, filename: e.filename }));
      const guideText = buildUploadGuideText({
        bgName: activeBgName,
        modeDef,
        themeName: activeTheme.name,
        slices: finalSlices,
      });
      entries.push({
        name: '00_UPLOAD_GUIDE.txt',
        data: new TextEncoder().encode(guideText),
      });
      const zipBytes = buildStoreZip(entries);
      const zipName = `steamtools-${sanitizeFilename(activeBgName)}-${mode}.zip`;
      triggerBlobDownload(new Blob([zipBytes as BlobPart], { type: 'application/zip' }), zipName);
    } finally {
      exporting = false;
    }
  }

  async function downloadSingleSlice(slice: SliceRect) {
    if (!activeBgImg) return;
    const encoded = await encodeSlicesConsistently(geometry.slices, activeBgImg);
    const match = encoded.find((e) => e.slice.id === slice.id);
    if (!match) return;
    const mime = match.ext === 'png' ? 'image/png' : 'image/jpeg';
    triggerBlobDownload(new Blob([match.bytes as BlobPart], { type: mime }), match.filename);
  }

  async function copyConsoleSnippet() {
    try {
      await navigator.clipboard.writeText(modeDef.consoleSnippet);
      copiedSnippet = true;
      setTimeout(() => { copiedSnippet = false; }, 2000);
    } catch {
      // Ignore clipboard failure
    }
  }

  function syncHash(bgUrlSlug?: string) {
    if (typeof window === 'undefined' || !window.history?.replaceState) return;
    const slug = bgUrlSlug ?? activeBgSlug;
    if (!slug || !slug.startsWith('753/')) return;
    const params = new URLSearchParams();
    params.set('bg', slug);
    params.set('m', mode);
    params.set('y', String(Math.round(Math.min(yOffset, geometry.maxY))));
    params.set('h', String(Math.round(cropHeight)));
    if (frameStyle !== 'clean') params.set('f', frameStyle);
    if (selectedThemeId !== 'auto') params.set('t', selectedThemeId);
    if (overlay.text.trim()) params.set('txt', overlay.text.trim().slice(0, 80));
    const nextUrl = `${window.location.pathname}#${params.toString()}`;
    window.history.replaceState(null, '', nextUrl);
  }

  async function copyShareLink() {
    syncHash();
    try {
      await navigator.clipboard.writeText(window.location.href);
      copiedShare = true;
      setTimeout(() => { copiedShare = false; }, 2000);
    } catch {
      // Ignore
    }
  }

  async function copyEmoteCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      copiedEmote = code;
      setTimeout(() => {
        if (copiedEmote === code) copiedEmote = '';
      }, 1600);
    } catch {
      // Ignore
    }
  }

  async function ensureEmotesLoaded() {
    if (emotesLoaded || loadingEmotes) return;
    loadingEmotes = true;
    try {
      const [catDoc, pricesDoc] = await Promise.all([
        loadDataset('data/emote_catalog_v3.json'),
        loadDataset('data/emote_prices_v3.json'),
      ]);
      const unpacked = getCfg().unpackGalleryV3(catDoc, pricesDoc);
      if (unpacked && Array.isArray(unpacked.items)) {
        allEmotes = normalizeGalleryItems(unpacked.items, unpacked.dates, 'emoticons');
        emotesLoaded = true;
      }
    } catch {
      // Non-fatal
    } finally {
      loadingEmotes = false;
    }
  }

  function onStagePointerDown(ev: PointerEvent) {
    isDragging = true;
    dragStartY = ev.clientY;
    dragStartOffset = yOffset;
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
  }

  function onStagePointerMove(ev: PointerEvent) {
    if (!isDragging) return;
    const cw = stageCanvasEl?.clientWidth || geometry.stageWidth;
    const pxRatio = geometry.stageWidth / Math.max(1, cw);
    const dySource = (ev.clientY - dragStartY) * pxRatio;
    yOffset = Math.max(0, Math.min(geometry.maxY, Math.round(dragStartOffset - dySource)));
  }

  function onStagePointerUp(ev: PointerEvent) {
    if (!isDragging) return;
    isDragging = false;
    try {
      (ev.currentTarget as HTMLElement).releasePointerCapture(ev.pointerId);
    } catch {
      // Ignore
    }
    scheduleSizeEstimate();
  }

  function onStageKeydown(ev: KeyboardEvent) {
    const step = ev.shiftKey ? 10 : 1;
    if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      yOffset = Math.max(0, yOffset - step);
    } else if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      yOffset = Math.min(geometry.maxY, yOffset + step);
    } else if (ev.key === 'PageUp') {
      ev.preventDefault();
      yOffset = Math.max(0, yOffset - 50);
    } else if (ev.key === 'PageDown') {
      ev.preventDefault();
      yOffset = Math.min(geometry.maxY, yOffset + 50);
    }
  }

  function snapOverlay(preset: 'center-main' | 'bridge-seam' | 'bottom-left') {
    if (preset === 'center-main') {
      overlay.xPercent = mode === 'artwork' || mode === 'screenshot' ? 41 : 50;
      overlay.yPercent = 50;
    } else if (preset === 'bridge-seam') {
      overlay.xPercent = mode === 'artwork' || mode === 'screenshot' ? 83 : 50;
      overlay.yPercent = 50;
    } else {
      overlay.xPercent = 18;
      overlay.yPercent = 88;
    }
  }

  function applyHashParams() {
    const hashStr = window.location.hash.replace(/^#/, '');
    const params = new URLSearchParams(hashStr);
    const reqMode = params.get('m') as ShowcaseModeId | null;
    if (reqMode && SHOWCASE_MODES.some((m) => m.id === reqMode)) mode = reqMode;
    if (params.has('y')) {
      const reqY = Number(params.get('y'));
      if (Number.isFinite(reqY) && reqY >= 0) yOffset = Math.round(reqY);
    }
    if (params.has('h')) {
      const reqH = Number(params.get('h'));
      if (Number.isFinite(reqH) && reqH >= STEAM_PROFILE_GEOMETRY.MIN_CROP_HEIGHT) {
        cropHeight = Math.round(reqH);
      }
    }
    const reqF = params.get('f') as SliceFrameStyle | null;
    if (reqF && ['clean', 'bevel', 'brackets', 'bottom-fade', 'vignette'].includes(reqF)) {
      frameStyle = reqF;
    }
    const reqT = params.get('t');
    if (reqT && (reqT === 'auto' || STEAM_PROFILE_THEMES.some((t) => t.id === reqT))) {
      selectedThemeId = reqT;
    }
    const reqTxt = params.get('txt');
    if (reqTxt) overlay.text = reqTxt.slice(0, 80);
    return params.get('bg') || '';
  }

  onMount(async () => {
    // Hydrate owned BGs / Emotes from localStorage if user imported them on gallery pages
    try {
      const rawOwnedBgs = JSON.parse(window.localStorage.getItem('st_owned_bgs_v2') || '[]');
      if (Array.isArray(rawOwnedBgs) && rawOwnedBgs.length > 0) {
        ownedBgSet = new Set(rawOwnedBgs.map((x) => normalizeBgOwnedKey(String(x))).filter(Boolean));
      }
      const rawOwnedEm = JSON.parse(window.localStorage.getItem('st_owned_emotes_v2') || '[]');
      if (Array.isArray(rawOwnedEm) && rawOwnedEm.length > 0) {
        ownedEmoteSet = new Set(rawOwnedEm.map((x) => normalizeEmoteOwnedKey(String(x))).filter(Boolean));
      }
    } catch {
      // Ignore storage errors
    }

    if (typeof ResizeObserver !== 'undefined') {
      resizeObs = new ResizeObserver(() => updatePreviewBgAlignment());
      if (stageCanvasEl) resizeObs.observe(stageCanvasEl);
      if (frameEl) resizeObs.observe(frameEl);
    }

    try {
      const [catDoc, pricesDoc] = await Promise.all([
        loadDataset('data/bg_catalog_v3.json'),
        loadDataset('data/bg_prices_v3.json'),
      ]);
      const unpacked = getCfg().unpackGalleryV3(catDoc, pricesDoc);
      allBgs = unpacked && Array.isArray(unpacked.items)
        ? normalizeGalleryItems(unpacked.items, unpacked.dates, 'backgrounds')
        : [];

      const reqBg = applyHashParams();
      const found = reqBg ? allBgs.find((b) => b.url === reqBg) : null;
      const initialBg =
        found ||
        allBgs.find((b) => b.saturation >= 100 && b.brightness >= 25 && b.brightness <= 90) ||
        allBgs[0];

      if (initialBg) {
        await selectCatalogBg(initialBg);
      }
    } catch (err: any) {
      bgError = err?.message || 'Failed to load backgrounds catalog.';
    } finally {
      loadingCatalog = false;
    }
  });

  onDestroy(() => {
    resizeObs?.disconnect();
    if (sizeTimer !== null) window.clearTimeout(sizeTimer);
    if (hashTimer !== null) window.clearTimeout(hashTimer);
    if (activeObjectUrl) URL.revokeObjectURL(activeObjectUrl);
  });
</script>

<!-- Hidden file input for custom local image uploads -->
<input
  bind:this={fileInputEl}
  type="file"
  accept="image/png,image/jpeg,image/webp,image/gif"
  class="st-visually-hidden"
  onchange={handleFileUpload}
/>

<!-- Top Action Bar -->
<section class="st-panel" aria-label="Steam Showcase Cropper Controls">
  <div class="st-deck-row">
    <div class="st-deck-group st-sc-title-group">
      <strong class="st-sc-active-title" title={activeBgName}>{activeBgName}</strong>
      <span class="st-pill">{bgWidth}&times;{bgHeight}</span>
      {#if activeBgMarketUrl}
        <a href={activeBgMarketUrl} target="_blank" rel="noopener noreferrer" class="st-btn st-btn-sm">
          Market &#8599;
        </a>
      {/if}
    </div>

    <div class="st-deck-group">
      <button type="button" class="st-btn st-btn-sm" onclick={pickRandomBg} disabled={allBgs.length === 0}>
        Surprise Me
      </button>
      <button type="button" class="st-btn st-btn-sm" onclick={() => fileInputEl?.click()}>
        Upload Image
      </button>
      {#if activeBgSlug.startsWith('753/')}
        <button type="button" class="st-btn st-btn-sm" onclick={copyShareLink}>
          {copiedShare ? 'Copied!' : 'Share Link'}
        </button>
      {/if}
      <button
        type="button"
        class="st-btn st-btn-primary st-btn-sm"
        disabled={!activeBgImg || exporting}
        onclick={downloadAllZip}
      >
        {exporting ? 'Packing ZIP...' : `Download ZIP (${geometry.slices.length} ${geometry.slices.length === 1 ? 'slice' : 'slices'})`}
      </button>
    </div>
  </div>

  {#if bgError}
    <div class="st-alert is-danger" role="alert" style="margin-top: 8px; margin-bottom: 0;">
      <span>{bgError}</span>
    </div>
  {:else if geometry.warning}
    <div class="st-alert is-warn" role="note" style="margin-top: 8px; margin-bottom: 0;">
      <span>{geometry.warning}</span>
    </div>
  {/if}
</section>

<!-- Main 2-Column Workspace -->
<div class="st-sc-layout">
  <!-- Left: Interactive Steam Profile Mockup + Slices/Upload Panel -->
  <div class="st-sc-stage-col">
    <div
      bind:this={frameEl}
      class="st-sc-profile-frame"
      class:is-drop-target={isFileDragOver}
      style:background-color={activeTheme.hex}
      style:background-image={activeBgSrc ? `url("${activeBgSrc}")` : 'none'}
      style:background-size={previewBgSize}
      style:background-position={previewBgPos}
      style:--sc-card-bg={activeTheme.cardBg}
      style:--sc-accent={activeTheme.accent}
      style:--sc-border={activeTheme.border}
      role="region"
      aria-label="Live Steam profile preview (drop an image file here to crop)"
      ondragover={(e) => { e.preventDefault(); isFileDragOver = true; }}
      ondragleave={() => { isFileDragOver = false; }}
      ondrop={(e) => {
        e.preventDefault();
        isFileDragOver = false;
        loadLocalFile(e.dataTransfer?.files?.[0]);
      }}
    >
      <div class="st-sc-profile-inner">
        <!-- Mock Steam Profile Header -->
        <div class="st-sc-header">
          <div class="st-sc-avatar" aria-hidden="true">
            <span>ST</span>
          </div>
          <div class="st-sc-header-info">
            <div class="st-sc-username">{mockupName || 'Steam User'}</div>
            <div class="st-sc-bio">Theme: {activeTheme.name}</div>
          </div>
          <div class="st-sc-level">
            <span>Level</span>
            <span class="st-sc-lvl-ring">50</span>
          </div>
        </div>

        <!-- Mock Steam 2-col Body (630px Showcase + Sidebar) -->
        <div class="st-sc-body">
          <div class="st-sc-left">
            <div class="st-sc-showcase-box">
              <div class="st-sc-showcase-head">
                <span>{modeDef.label}</span>
                <span class="st-sc-drag-hint">Drag Y ({Math.min(yOffset, geometry.maxY)}px)</span>
              </div>
              <div
                class="st-sc-canvas-wrap"
                class:is-dragging={isDragging}
                role="slider"
                tabindex="0"
                aria-label="Vertical crop offset (use ArrowUp and ArrowDown keys to nudge)"
                aria-valuemin={0}
                aria-valuemax={geometry.maxY}
                aria-valuenow={Math.min(yOffset, geometry.maxY)}
                onpointerdown={onStagePointerDown}
                onpointermove={onStagePointerMove}
                onpointerup={onStagePointerUp}
                onpointercancel={onStagePointerUp}
                onkeydown={onStageKeydown}
              >
                {#if loadingBgImage}
                  <div class="st-sc-loading">Loading full-resolution background...</div>
                {/if}
                <canvas bind:this={stageCanvasEl} class="st-sc-canvas"></canvas>
              </div>
            </div>
          </div>

          <div class="st-sc-right" aria-hidden="true">
            <div class="st-sc-side-box">
              <div class="st-sc-side-status">Currently Online</div>
              <div class="st-sc-side-row"><span>Badges</span><strong>42</strong></div>
              <div class="st-sc-side-row"><span>Games</span><strong>318</strong></div>
              <div class="st-sc-side-row"><span>Inventory</span><strong>1,240</strong></div>
              <div class="st-sc-side-row"><span>Screenshots</span><strong>64</strong></div>
              <div class="st-sc-side-row"><span>Artwork</span><strong>12</strong></div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Individual Slice Downloads + 3-Step Upload Checklist -->
    <div class="st-panel st-sc-export-panel" style="margin-top: 10px;">
      <div class="st-deck-row" style="margin-bottom: 8px;">
        <div class="st-deck-group">
          <span style="font-weight: 600; font-size: 12.5px;">Slices (5 MB Steam limit):</span>
          {#each geometry.slices as slice (slice.id)}
            {@const sz = sliceSizeMap[slice.id]}
            <button
              type="button"
              class="st-btn st-btn-sm"
              disabled={!activeBgImg}
              onclick={() => void downloadSingleSlice(slice)}
              title={`Download ${slice.filename}`}
            >
              <span>{slice.label} ({slice.width}&times;{slice.height})</span>
              {#if sz}
                <span
                  class="st-sc-size-tag"
                  class:is-warn={sz.bytes > 4_000_000}
                >
                  {formatBytes(sz.bytes)} {sz.ext.toUpperCase()}
                </span>
              {/if}
            </button>
          {/each}
        </div>
      </div>

      <div class="st-sc-console-box">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 6px;">
          <span style="font-size: 12px; font-weight: 600;">
            3-Step Steam Upload: 1) Open
            <a href={modeDef.uploadUrl} target="_blank" rel="noopener noreferrer">Steam Upload &#8599;</a>, select slice &amp; title FIRST &rarr; 2) Paste in Console (F12) &rarr; 3) Certify &amp; Save
          </span>
          <button type="button" class="st-btn st-btn-sm" onclick={copyConsoleSnippet}>
            {copiedSnippet ? 'Copied!' : 'Copy Snippet'}
          </button>
        </div>
        <code class="st-sc-code">{modeDef.consoleSnippet}</code>
        <div style="font-size: 11px; color: var(--st-text-muted); margin-top: 5px;">
          Tip: A thin 1px preview strip in Steam&rsquo;s showcase picker is normal &mdash; it renders full-height on your profile!
        </div>
      </div>
    </div>
  </div>

  <!-- Right: Control Sidebar -->
  <aside class="st-panel st-sc-sidebar" aria-label="Showcase editor controls">
    <div class="st-sc-tabs" role="tablist">
      <button type="button" role="tab" aria-selected={activeTab === 'bg'} class="st-btn st-btn-sm" class:st-btn-primary={activeTab === 'bg'} onclick={() => { activeTab = 'bg'; }}>
        Backgrounds
      </button>
      <button type="button" role="tab" aria-selected={activeTab === 'crop'} class="st-btn st-btn-sm" class:st-btn-primary={activeTab === 'crop'} onclick={() => { activeTab = 'crop'; }}>
        Crop
      </button>
      <button type="button" role="tab" aria-selected={activeTab === 'style'} class="st-btn st-btn-sm" class:st-btn-primary={activeTab === 'style'} onclick={() => { activeTab = 'style'; }}>
        Style
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === 'emotes'}
        class="st-btn st-btn-sm"
        class:st-btn-primary={activeTab === 'emotes'}
        onclick={() => {
          activeTab = 'emotes';
          void ensureEmotesLoaded();
        }}
      >
        Emotes
      </button>
    </div>

    {#if activeTab === 'bg'}
      <div class="st-sc-tab-body">
        <input
          type="search"
          class="st-input"
          style="width: 100%;"
          placeholder={`Search ${allBgs.length ? allBgs.length.toLocaleString() : '67,000+'} Steam backgrounds...`}
          aria-label="Search Steam backgrounds"
          bind:value={bgSearch}
        />
        <div class="st-seg-group st-sc-mood-bar" role="group" aria-label="Background mood filter">
          {#each [
            { id: 'all', label: 'All' },
            { id: 'dark', label: 'Dark' },
            { id: 'vibrant', label: 'Vibrant' },
            { id: 'budget', label: '<$0.15' },
            ...(ownedBgSet.size > 0 ? [{ id: 'owned', label: `Owned (${ownedBgSet.size})` }] : []),
          ] as m}
            <button
              type="button"
              class="st-btn st-btn-sm"
              class:is-pressed={bgMood === m.id}
              aria-pressed={bgMood === m.id}
              onclick={() => { bgMood = m.id as any; }}
            >
              {m.label}
            </button>
          {/each}
        </div>

        {#if loadingCatalog}
          <p style="font-size: 12.5px; color: var(--st-text-muted); margin-top: 12px;">Loading backgrounds catalog...</p>
        {:else}
          <div style="font-size: 11px; color: var(--st-text-muted); margin-top: 6px;">
            Showing {visibleBgs.length.toLocaleString()} of {allFilteredBgs.length.toLocaleString()} backgrounds
          </div>
          <div class="st-sc-bg-grid">
            {#each visibleBgs as bg (bg.url)}
              {@const priceStr = formatGalleryPrice(bg.priceUsd)}
              <button
                type="button"
                class="st-sc-bg-card"
                class:is-active={activeBgSlug === bg.url || pendingBgSlug === bg.url}
                title={`${bg.name} — ${bg.game} (${priceStr})`}
                onclick={() => void selectCatalogBg(bg)}
              >
                <span class="st-sc-thumb-box">
                  {#if bg.hasPos}
                    <span
                      class="st-sc-bg-sprite"
                      style:background-image={`url("${getCfg().CDN_BASE}/backgrounds/${bg.sheet}.webp?v4")`}
                      style:background-position={`-${bg.col * 256}px -${bg.row * 160}px`}
                    ></span>
                  {:else if bg.img}
                    <img
                      src={getBgFallbackThumbUrl(bg)}
                      alt={bg.name}
                      loading="lazy"
                      decoding="async"
                    />
                  {/if}
                </span>
                <span class="st-sc-bg-meta">
                  <span class="st-sc-bg-name">{bg.name}</span>
                  <span class="st-sc-bg-price">{priceStr}</span>
                </span>
              </button>
            {/each}
          </div>
          {#if visibleBgs.length < allFilteredBgs.length}
            <button
              type="button"
              class="st-btn st-btn-sm"
              style="width: 100%; margin-top: 8px;"
              onclick={() => { bgVisibleLimit += BG_PAGE_STEP; }}
            >
              Load more ({(allFilteredBgs.length - visibleBgs.length).toLocaleString()} left)
            </button>
          {/if}
        {/if}
      </div>
    {:else if activeTab === 'crop'}
      <div class="st-sc-tab-body">
        <label class="st-sc-field-label" for="st-sc-mode">Showcase Mode</label>
        <select
          id="st-sc-mode"
          class="st-select"
          style="width: 100%;"
          value={mode}
          onchange={(e) => {
            const next = (e.currentTarget as HTMLSelectElement).value as ShowcaseModeId;
            mode = next;
            const def = SHOWCASE_MODES.find((m) => m.id === next);
            if (def) {
              cropHeight = Math.min(def.defaultHeight, Math.max(STEAM_PROFILE_GEOMETRY.MIN_CROP_HEIGHT, bgHeight));
              yOffset = Math.min(yOffset, Math.max(0, bgHeight - cropHeight));
            }
          }}
        >
          {#each SHOWCASE_MODES as m}
            <option value={m.id}>{m.label}</option>
          {/each}
        </select>

        <div class="st-sc-field-label" style="margin-top: 10px;">Vertical Position Presets</div>
        <div style="display: flex; flex-wrap: wrap; gap: 5px;">
          {#each Y_OFFSET_PRESETS as preset}
            <button
              type="button"
              class="st-btn st-btn-sm"
              class:st-btn-primary={Math.abs(yOffset - preset.y) <= 4}
              onclick={() => { yOffset = Math.min(preset.y, geometry.maxY); }}
            >
              {preset.label}
            </button>
          {/each}
        </div>

        <label class="st-sc-field-label" for="st-sc-y" style="margin-top: 10px;">
          Y-Offset: <strong>{Math.min(yOffset, geometry.maxY)}px</strong>
        </label>
        <input
          id="st-sc-y"
          type="range"
          min="0"
          max={geometry.maxY}
          bind:value={yOffset}
          style="width: 100%;"
        />

        <label class="st-sc-field-label" for="st-sc-h" style="margin-top: 10px;">
          Showcase Height: <strong>{geometry.stageHeight}px</strong>
        </label>
        <input
          id="st-sc-h"
          type="range"
          min={STEAM_PROFILE_GEOMETRY.MIN_CROP_HEIGHT}
          max={Math.max(STEAM_PROFILE_GEOMETRY.MIN_CROP_HEIGHT, Math.min(960, bgHeight))}
          value={cropHeight}
          oninput={(e) => {
            const nextH = Number((e.currentTarget as HTMLInputElement).value);
            cropHeight = nextH;
            yOffset = Math.min(yOffset, Math.max(0, bgHeight - nextH));
          }}
          style="width: 100%;"
        />

        <label class="st-sc-field-label" for="st-sc-theme" style="margin-top: 12px;">
          Steam Profile Theme
        </label>
        <select id="st-sc-theme" class="st-select" style="width: 100%;" bind:value={selectedThemeId}>
          <option value="auto">Auto-Match: {recommendedTheme.name}</option>
          {#each STEAM_PROFILE_THEMES as t}
            <option value={t.id}>{t.name}</option>
          {/each}
        </select>

        <label class="st-sc-field-label" for="st-sc-name" style="margin-top: 10px;">
          Preview Profile Name
        </label>
        <input id="st-sc-name" type="text" class="st-input" style="width: 100%;" bind:value={mockupName} />
      </div>
    {:else if activeTab === 'style'}
      <div class="st-sc-tab-body">
        <div class="st-sc-field-label">Seam-Safe Slice Frame</div>
        <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 5px;">
          {#each [
            { id: 'clean', label: 'Clean Seamless' },
            { id: 'bevel', label: 'Glass Bevel' },
            { id: 'brackets', label: 'Outer Brackets' },
            { id: 'bottom-fade', label: 'Bottom Fade' },
            { id: 'vignette', label: 'Soft Vignette' },
          ] as st}
            <button
              type="button"
              class="st-btn st-btn-sm"
              class:st-btn-primary={frameStyle === st.id}
              onclick={() => { frameStyle = st.id as SliceFrameStyle; }}
            >
              {st.label}
            </button>
          {/each}
        </div>

        <label class="st-sc-field-label" for="st-sc-text" style="margin-top: 12px;">
          Gap-Bridging Text Overlay
        </label>
        <input
          id="st-sc-text"
          type="text"
          class="st-input"
          style="width: 100%;"
          placeholder="e.g. WELCOME TO MY PROFILE"
          bind:value={overlay.text}
        />

        <div style="display: grid; grid-template-columns: 1fr auto; gap: 6px; margin-top: 8px; align-items: end;">
          <div>
            <label class="st-sc-field-label" for="st-sc-font">Font Style</label>
            <select id="st-sc-font" class="st-select" style="width: 100%;" bind:value={overlay.fontFamily}>
              {#each OVERLAY_FONT_PRESETS as fp}
                <option value={fp.stack}>{fp.label}</option>
              {/each}
            </select>
          </div>
          <button
            type="button"
            class="st-btn st-btn-sm"
            class:st-btn-primary={overlay.uppercase}
            onclick={() => { overlay.uppercase = !overlay.uppercase; }}
            title="Toggle uppercase"
          >
            AA
          </button>
        </div>

        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 8px;">
          <div>
            <label class="st-sc-field-label" for="st-sc-glow-lvl">Glow</label>
            <select id="st-sc-glow-lvl" class="st-select" style="width: 100%;" bind:value={overlay.glowLevel}>
              <option value="off">Off</option>
              <option value="subtle">Subtle</option>
              <option value="neon">Neon</option>
            </select>
          </div>
          <div>
            <label class="st-sc-field-label" for="st-sc-stroke-lvl">Outline</label>
            <select id="st-sc-stroke-lvl" class="st-select" style="width: 100%;" bind:value={overlay.strokeLevel}>
              <option value="off">Off</option>
              <option value="crisp">Crisp</option>
              <option value="heavy">Heavy</option>
            </select>
          </div>
        </div>

        <label class="st-sc-field-label" for="st-sc-fsize" style="margin-top: 8px;">
          Font Size: <strong>{overlay.fontSize}px</strong>
        </label>
        <input id="st-sc-fsize" type="range" min="18" max="96" bind:value={overlay.fontSize} style="width: 100%;" />

        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 8px;">
          <div>
            <label class="st-sc-field-label" for="st-sc-col">Text Color</label>
            <input id="st-sc-col" type="color" bind:value={overlay.color} style="width: 100%; height: 28px;" />
          </div>
          <div>
            <label class="st-sc-field-label" for="st-sc-glow">Glow Color</label>
            <input
              id="st-sc-glow"
              type="color"
              value={effectiveGlowColor}
              oninput={(e) => {
                overlay.glowColor = (e.currentTarget as HTMLInputElement).value;
                overlay.glowCustom = true;
              }}
              style="width: 100%; height: 28px;"
            />
          </div>
        </div>

        <div style="display: flex; gap: 4px; margin-top: 8px;">
          <button type="button" class="st-btn st-btn-sm" style="flex: 1;" onclick={() => snapOverlay('center-main')}>Center Main</button>
          <button type="button" class="st-btn st-btn-sm" style="flex: 1;" onclick={() => snapOverlay('bridge-seam')}>Bridge Seam</button>
          <button type="button" class="st-btn st-btn-sm" style="flex: 1;" onclick={() => snapOverlay('bottom-left')}>Bottom-Left</button>
        </div>

        <label class="st-sc-field-label" for="st-sc-tx" style="margin-top: 8px;">
          Horizontal Position: <strong>{overlay.xPercent}%</strong>
        </label>
        <input id="st-sc-tx" type="range" min="3" max="97" bind:value={overlay.xPercent} style="width: 100%;" />

        <label class="st-sc-field-label" for="st-sc-ty" style="margin-top: 6px;">
          Vertical Position: <strong>{overlay.yPercent}%</strong>
        </label>
        <input id="st-sc-ty" type="range" min="3" max="97" bind:value={overlay.yPercent} style="width: 100%;" />
      </div>
    {:else}
      <div class="st-sc-tab-body">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 6px;">
          <div class="st-seg-group" role="group" aria-label="Emoticon price filter">
            <button type="button" class="st-btn st-btn-sm" class:is-pressed={emoteFilter === 'budget'} onclick={() => { emoteFilter = 'budget'; emoteOffset = 0; }}>
              &le;$0.10
            </button>
            <button type="button" class="st-btn st-btn-sm" class:is-pressed={emoteFilter === 'all'} onclick={() => { emoteFilter = 'all'; emoteOffset = 0; }}>
              All
            </button>
            {#if ownedEmoteSet.size > 0}
              <button type="button" class="st-btn st-btn-sm" class:is-pressed={emoteFilter === 'owned'} onclick={() => { emoteFilter = 'owned'; emoteOffset = 0; }}>
                Owned
              </button>
            {/if}
          </div>
          <button type="button" class="st-btn st-btn-sm" onclick={() => { emoteOffset += 16; }}>
            Next 16
          </button>
        </div>

        <div style="font-size: 11.5px; color: var(--st-text-muted); margin-bottom: 8px;">
          Color-matched from 88k emotes. Click to copy <code>:code:</code>.
        </div>

        {#if loadingEmotes}
          <p style="font-size: 12.5px; color: var(--st-text-muted);">Loading emoticons catalog...</p>
        {:else if matchedEmotes.length > 0}
          <div class="st-sc-emote-grid">
            {#each matchedEmotes as em (em.url)}
              {@const code = `:${em.name.replace(/^:+|:+$/g, '')}:`}
              {@const priceStr = formatGalleryPrice(em.priceUsd)}
              <button
                type="button"
                class="st-sc-emote-btn"
                title={`${code} — ${em.game} (${priceStr})`}
                onclick={() => void copyEmoteCode(code)}
              >
                <img
                  src={`https://emotes.steam.tools/${encodeURIComponent(em.name.replace(/^:+|:+$/g, ''))}`}
                  alt={code}
                  width="24"
                  height="24"
                  loading="lazy"
                />
                <span>{copiedEmote === code ? 'Copied!' : priceStr}</span>
              </button>
            {/each}
          </div>

          {#if emoteDivider.text}
            <div style="margin-top: 10px;">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 4px; margin-bottom: 5px; flex-wrap: wrap;">
                <span class="st-sc-field-label" style="margin: 0;">Info-Box Divider</span>
                <div style="display: flex; gap: 4px;">
                  <select class="st-select" style="height: 24px; font-size: 11px; padding: 0 5px;" bind:value={dividerPattern} aria-label="Divider pattern">
                    <option value="solid">1-Emote</option>
                    <option value="alternating">2-Emote</option>
                    <option value="trio">3-Emote</option>
                  </select>
                  <button
                    type="button"
                    class="st-btn st-btn-sm"
                    onclick={() => void copyEmoteCode(emoteDivider.text)}
                  >
                    {copiedEmote === emoteDivider.text ? 'Copied!' : 'Copy Bar'}
                  </button>
                </div>
              </div>
              <div class="st-sc-divider-preview" aria-hidden="true">
                {#each emoteDivider.items as em, i (`${em.url}-${i}`)}
                  <img
                    src={`https://emotes.steam.tools/${encodeURIComponent(em.name.replace(/^:+|:+$/g, ''))}`}
                    alt=""
                    width="18"
                    height="18"
                  />
                {/each}
              </div>
              <code class="st-sc-code st-sc-code-nowrap" style="font-size: 11px;">{emoteDivider.text}</code>
              <div style="font-size: 10.5px; color: var(--st-text-muted); margin-top: 4px;">
                Steam only renders <code>:emotes:</code> you own in your inventory.
              </div>
            </div>
          {/if}
        {/if}
      </div>
    {/if}
  </aside>
</div>

<style>
  .st-sc-title-group {
    min-width: 0;
    flex: 1 1 200px;
  }

  .st-sc-active-title {
    font-size: 13.5px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 100%;
  }

  .st-sc-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 352px;
    gap: 12px;
    align-items: start;
  }

  .st-sc-profile-frame {
    position: relative;
    border-radius: 6px;
    overflow: hidden;
    border: 1px solid var(--st-border);
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.16);
    background-repeat: no-repeat;
    padding: 16px 14px 20px;
  }

  .st-sc-profile-frame.is-drop-target {
    outline: 2px dashed var(--st-link);
    outline-offset: -4px;
  }

  .st-sc-profile-inner {
    max-width: 820px;
    margin: 0 auto;
    background: var(--sc-card-bg, rgba(22, 32, 45, 0.86));
    border: 1px solid var(--sc-border, rgba(102, 192, 244, 0.28));
    border-radius: 5px;
    padding: 12px;
    color: #e5ecf4;
    backdrop-filter: blur(2px);
  }

  .st-sc-header {
    display: flex;
    align-items: center;
    gap: 12px;
    padding-bottom: 10px;
    margin-bottom: 10px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  }

  .st-sc-avatar {
    width: 60px;
    height: 60px;
    border-radius: 4px;
    border: 2px solid var(--sc-accent, #66c0f4);
    background: rgba(0, 0, 0, 0.45);
    display: grid;
    place-items: center;
    font-weight: 700;
    font-size: 18px;
    color: var(--sc-accent, #66c0f4);
    flex: none;
  }

  .st-sc-header-info {
    flex: 1;
    min-width: 0;
  }

  .st-sc-username {
    font-size: 17px;
    font-weight: 600;
    color: #ffffff;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .st-sc-bio {
    font-size: 12px;
    color: rgba(229, 236, 244, 0.75);
    margin-top: 2px;
  }

  .st-sc-level {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: rgba(229, 236, 244, 0.85);
    flex: none;
  }

  .st-sc-lvl-ring {
    width: 28px;
    height: 28px;
    border-radius: 50%;
    border: 2px solid var(--sc-accent, #66c0f4);
    display: grid;
    place-items: center;
    font-size: 12px;
    font-weight: 700;
  }

  .st-sc-body {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 170px;
    gap: 12px;
    align-items: start;
  }

  .st-sc-showcase-box {
    background: rgba(0, 0, 0, 0.24);
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 4px;
    padding: 8px;
  }

  .st-sc-showcase-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 2px 8px;
    font-size: 11.5px;
    color: rgba(229, 236, 244, 0.85);
    margin-bottom: 7px;
  }

  .st-sc-drag-hint {
    font-size: 11px;
    color: var(--sc-accent, #66c0f4);
  }

  .st-sc-canvas-wrap {
    position: relative;
    width: 100%;
    cursor: ns-resize;
    touch-action: none;
    user-select: none;
    border-radius: 3px;
    overflow: hidden;
    background: transparent;
    min-height: 140px;
  }

  .st-sc-canvas-wrap.is-dragging,
  .st-sc-canvas-wrap:focus-visible {
    outline: 2px solid var(--sc-accent, #66c0f4);
  }

  .st-sc-canvas {
    display: block;
    width: 100%;
    height: auto;
  }

  .st-sc-loading {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: rgba(15, 20, 27, 0.72);
    color: #ffffff;
    font-size: 13px;
    z-index: 2;
  }

  .st-sc-side-box {
    background: rgba(0, 0, 0, 0.35);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 4px;
    padding: 10px;
    font-size: 12px;
  }

  .st-sc-side-status {
    color: var(--sc-accent, #66c0f4);
    font-weight: 600;
    margin-bottom: 10px;
  }

  .st-sc-side-row {
    display: flex;
    justify-content: space-between;
    padding: 4px 0;
    color: rgba(229, 236, 244, 0.75);
  }

  .st-sc-size-tag {
    margin-left: 4px;
    padding: 0 4px;
    border-radius: 3px;
    font-size: 10.5px;
    background: var(--st-surface);
    color: var(--st-text-muted);
    border: 1px solid var(--st-border);
  }

  .st-sc-size-tag.is-warn {
    color: #f0ad4e;
    border-color: #f0ad4e;
  }

  .st-sc-console-box {
    padding: 8px 10px;
    border-radius: 4px;
    background: var(--st-surface-alt);
    border: 1px solid var(--st-border);
  }

  .st-sc-code {
    display: block;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 11.5px;
    word-break: break-all;
    color: var(--st-text);
    background: var(--st-surface);
    padding: 6px 8px;
    border-radius: 4px;
    border: 1px solid var(--st-border);
  }

  .st-sc-code-nowrap {
    word-break: normal;
    white-space: nowrap;
    overflow-x: auto;
  }

  .st-sc-sidebar {
    position: sticky;
    top: 10px;
  }

  .st-sc-tabs {
    display: flex;
    gap: 4px;
    margin-bottom: 10px;
  }

  .st-sc-tabs .st-btn {
    flex: 1 1 auto;
    padding: 0 6px;
    font-size: 11.5px;
  }

  .st-sc-mood-bar {
    display: flex;
    width: 100%;
    margin-top: 6px;
  }

  .st-sc-mood-bar .st-btn {
    flex: 1 1 auto;
    padding: 0 6px;
  }

  .st-sc-tab-body {
    display: flex;
    flex-direction: column;
  }

  .st-sc-field-label {
    display: block;
    font-size: 12px;
    font-weight: 600;
    color: var(--st-text);
    margin-bottom: 4px;
  }

  .st-sc-bg-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
    margin-top: 6px;
    max-height: 460px;
    overflow-y: auto;
    padding-right: 2px;
  }

  .st-sc-bg-card {
    display: flex;
    flex-direction: column;
    padding: 0;
    border: 1px solid var(--st-border);
    border-radius: 4px;
    overflow: hidden;
    background: var(--st-surface-alt);
    color: var(--st-text);
    cursor: pointer;
    text-align: left;
  }

  .st-sc-bg-card.is-active,
  .st-sc-bg-card:hover {
    border-color: var(--st-link);
  }

  /* Container-query exact scaling of 256x160 sprite cells */
  .st-sc-thumb-box {
    display: block;
    position: relative;
    width: 100%;
    aspect-ratio: 16 / 10;
    overflow: hidden;
    background: #14181f;
    container-type: inline-size;
  }

  .st-sc-thumb-box img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .st-sc-bg-sprite {
    display: block;
    width: 256px;
    height: 160px;
    background-repeat: no-repeat;
    transform-origin: top left;
    transform: scale(calc(100cqw / 256px));
  }

  .st-sc-bg-meta {
    display: flex;
    justify-content: space-between;
    gap: 4px;
    padding: 4px 6px;
    font-size: 11px;
  }

  .st-sc-bg-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1;
  }

  .st-sc-bg-price {
    color: var(--st-text-muted);
    flex: none;
  }

  .st-sc-emote-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 6px;
  }

  .st-sc-emote-btn {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    padding: 6px 4px;
    border-radius: 4px;
    border: 1px solid var(--st-border);
    background: var(--st-surface-alt);
    color: var(--st-text-muted);
    font-size: 10.5px;
    cursor: pointer;
  }

  .st-sc-emote-btn:hover {
    border-color: var(--st-link);
    color: var(--st-text);
  }

  .st-sc-divider-preview {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 2px;
    padding: 5px 6px;
    margin-bottom: 5px;
    border-radius: 4px;
    background: #161b22;
    border: 1px solid var(--st-border);
    overflow-x: auto;
  }

  @media (max-width: 960px) {
    .st-sc-layout {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .st-sc-stage-col {
      display: contents;
    }
    .st-sc-profile-frame {
      order: 1;
    }
    .st-sc-sidebar {
      order: 2;
      position: static;
    }
    .st-sc-export-panel {
      order: 3;
      margin-top: 0 !important;
    }
  }

  @media (max-width: 680px) {
    .st-sc-profile-frame {
      padding: 10px 8px 12px;
    }
    .st-sc-profile-inner {
      padding: 8px;
    }
    .st-sc-avatar {
      width: 44px;
      height: 44px;
      font-size: 14px;
    }
    .st-sc-body {
      grid-template-columns: 1fr;
    }
    .st-sc-right {
      display: none;
    }
  }
</style>
