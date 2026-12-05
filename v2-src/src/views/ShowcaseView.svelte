<script lang="ts">
  import { onMount } from 'svelte';
  import {
    computeShardHex64,
    fetchCdnJson,
    getCfg,
    loadDataset,
  } from '../lib/bridge.ts';
  import { currencyStore } from '../lib/currency.svelte.ts';
  import {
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
    matchSteamProfileTheme,
    rankColorMatchedEmotes,
    rgbToSteamHls,
    SHOWCASE_MODES,
    STEAM_PROFILE_GEOMETRY,
    STEAM_PROFILE_THEMES,
    Y_OFFSET_PRESETS,
    type ShowcaseModeId,
    type SliceFrameStyle,
    type SliceRect,
    type SteamProfileTheme,
    type TextOverlayConfig,
    type ZipEntryInput,
  } from '../lib/showcase-logic.ts';

  const BG_IMAGE_SHARD_CACHE = new Map<string, Record<string, string>>();

  // Catalog state (shallow raw arrays to avoid Svelte proxy overhead on 155k items)
  let allBgs = $state.raw<GalleryItem[]>([]);
  let allEmotes = $state.raw<GalleryItem[]>([]);
  let loadingCatalog = $state(true);
  let loadingEmotes = $state(false);
  let emotesLoaded = $state(false);

  // Active background image state
  let activeBgName = $state('Loading background...');
  let activeBgSlug = $state('');
  let activeBgMarketUrl = $state('');
  let activeBgSrc = $state('');
  let activeBgImg = $state.raw<HTMLImageElement | null>(null);
  let bgWidth = $state(1920);
  let bgHeight = $state(1080);
  let loadingBgImage = $state(false);
  let bgError = $state('');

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
    yPercent: 50,
    xPercent: 50,
    fontFamily: '"Oswald", "Segoe UI", sans-serif',
  });

  // UI state
  let activeTab = $state<'bg' | 'crop' | 'style' | 'emotes'>('bg');
  let bgSearch = $state('');
  let bgMood = $state<'all' | 'dark' | 'vibrant' | 'budget'>('all');
  let exporting = $state(false);
  let copiedSnippet = $state(false);
  let copiedShare = $state(false);
  let copiedEmote = $state('');
  let dragStartY = 0;
  let dragStartOffset = 0;
  let isDragging = $state(false);

  let fileInputEl = $state<HTMLInputElement | null>(null);
  let stageCanvasEl = $state<HTMLCanvasElement | null>(null);

  let modeDef = $derived(SHOWCASE_MODES.find((m) => m.id === mode) || SHOWCASE_MODES[0]);
  let activeTheme = $derived(
    selectedThemeId === 'auto'
      ? recommendedTheme
      : (STEAM_PROFILE_THEMES.find((t) => t.id === selectedThemeId) || recommendedTheme),
  );

  let geometry = $derived.by(() =>
    computeSliceRects(bgWidth, bgHeight, mode, yOffset, cropHeight),
  );

  let filteredBgs = $derived.by(() => {
    const q = bgSearch.trim().toLowerCase();
    const out: GalleryItem[] = [];
    for (let i = 0; i < allBgs.length; i += 1) {
      const b = allBgs[i];
      if (bgMood === 'dark' && b.brightness > 55) continue;
      if (bgMood === 'vibrant' && b.saturation < 120) continue;
      if (bgMood === 'budget' && (!Number.isFinite(b.priceUsd) || b.priceUsd <= 0 || b.priceUsd > 0.15)) continue;
      if (q && !b.nameLower.includes(q) && !b.gameLower.includes(q) && !b.appid.includes(q)) continue;
      out.push(b);
      if (out.length >= 48) break;
    }
    return out;
  });

  let matchedEmotes = $derived.by(() => {
    if (!emotesLoaded || allEmotes.length === 0) return [];
    return rankColorMatchedEmotes(dominantHls, allEmotes, 16);
  });

  let emoteDividerBar = $derived(buildEmoteDividerBar(matchedEmotes, 14));

  function sanitizeFilename(raw: string): string {
    return (
      String(raw || 'showcase')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'showcase'
    );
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
      c.width = 32;
      c.height = 32;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, 32, 32);
      const rgba = ctx.getImageData(0, 0, 32, 32).data;
      const avgRgb = computeAverageRgb(rgba);
      recommendedTheme = matchSteamProfileTheme(avgRgb);
      dominantHls = rgbToSteamHls(avgRgb[0], avgRgb[1], avgRgb[2]);
    } catch {
      // Fallback gracefully if image cannot be sampled
    }
  }

  async function loadImageIntoStage(srcUrl: string, label: string, slug: string, marketUrl = '') {
    loadingBgImage = true;
    bgError = '';
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = 'anonymous';
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to load background image via CORS proxy.'));
        el.src = srcUrl;
      });
      activeBgImg = img;
      activeBgSrc = srcUrl;
      activeBgName = label;
      activeBgSlug = slug;
      activeBgMarketUrl = marketUrl;
      bgWidth = img.naturalWidth || 1920;
      bgHeight = img.naturalHeight || 1080;
      yOffset = Math.min(yOffset, Math.max(0, bgHeight - 120));
      cropHeight = Math.min(cropHeight, Math.max(120, bgHeight - yOffset));
      extractThemeAndHls(img);
    } catch (err: any) {
      bgError = err?.message || 'Could not load background image.';
    } finally {
      loadingBgImage = false;
    }
  }

  async function selectCatalogBg(bg: GalleryItem) {
    loadingBgImage = true;
    bgError = '';
    const hash = await resolveBgEconomyHash(bg);
    if (!hash) {
      loadingBgImage = false;
      bgError = `Could not resolve full-size image for "${bg.name}". Try another background.`;
      return;
    }
    const proxyUrl = buildCorsBgProxyUrl(hash);
    const marketUrl = `https://steamcommunity.com/market/listings/${bg.url}`;
    await loadImageIntoStage(proxyUrl, `${bg.name} (${bg.game})`, bg.url, marketUrl);
    syncHash(bg.url);
  }

  function pickRandomBg() {
    const pool = filteredBgs.length > 0 ? filteredBgs : allBgs;
    if (pool.length === 0) return;
    const picked = pool[Math.floor(Math.random() * pool.length)];
    void selectCatalogBg(picked);
  }

  function handleFileUpload(ev: Event) {
    const input = ev.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const objUrl = URL.createObjectURL(file);
    void loadImageIntoStage(objUrl, file.name, sanitizeFilename(file.name), '');
  }

  function drawFrameDecoration(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    style: SliceFrameStyle,
    accent: string,
  ) {
    if (style === 'clean') return;
    ctx.save();
    if (style === 'bevel') {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.lineWidth = 2;
      ctx.strokeRect(1, 1, w - 2, h - 2);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.lineWidth = 1;
      ctx.strokeRect(2.5, 2.5, w - 5, h - 5);
    } else if (style === 'brackets') {
      const len = Math.min(26, Math.floor(Math.min(w, h) * 0.25));
      ctx.strokeStyle = accent;
      ctx.lineWidth = 3;
      ctx.beginPath();
      // TL
      ctx.moveTo(4, 4 + len); ctx.lineTo(4, 4); ctx.lineTo(4 + len, 4);
      // TR
      ctx.moveTo(w - 4 - len, 4); ctx.lineTo(w - 4, 4); ctx.lineTo(w - 4, 4 + len);
      // BL
      ctx.moveTo(4, h - 4 - len); ctx.lineTo(4, h - 4); ctx.lineTo(4 + len, h - 4);
      // BR
      ctx.moveTo(w - 4 - len, h - 4); ctx.lineTo(w - 4, h - 4); ctx.lineTo(w - 4, h - 4 - len);
      ctx.stroke();
    } else if (style === 'bottom-fade') {
      const grad = ctx.createLinearGradient(0, h * 0.72, 0, h);
      grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0.72)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, h * 0.72, w, h * 0.28);
    }
    ctx.restore();
  }

  function drawOverlayInSlice(
    ctx: CanvasRenderingContext2D,
    slice: SliceRect,
    stageW: number,
    stageH: number,
  ) {
    const txt = overlay.text.trim();
    if (!txt) return;
    ctx.save();
    ctx.font = `700 ${overlay.fontSize}px ${overlay.fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const globalX = (overlay.xPercent / 100) * stageW;
    const globalY = (overlay.yPercent / 100) * stageH;
    const localX = globalX - slice.stageX;
    const localY = globalY - slice.stageY;
    ctx.shadowColor = overlay.glowColor;
    ctx.shadowBlur = 14;
    ctx.lineWidth = Math.max(2, Math.round(overlay.fontSize * 0.08));
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
    ctx.strokeText(txt, localX, localY);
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
    drawFrameDecoration(ctx, slice.width, slice.height, frameStyle, activeTheme.accent);
    drawOverlayInSlice(ctx, slice, geometry.stageWidth, geometry.stageHeight);
    return c;
  }

  // Re-render live showcase preview canvas whenever image/geometry/style/overlay changes
  $effect(() => {
    const canvas = stageCanvasEl;
    const img = activeBgImg;
    const geo = geometry;
    // Touch reactive deps explicitly
    void frameStyle;
    void activeTheme;
    void overlay.text;
    void overlay.fontSize;
    void overlay.color;
    void overlay.glowColor;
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
      drawFrameDecoration(ctx, slice.width, slice.height, frameStyle, activeTheme.accent);
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.rect(slice.stageX, slice.stageY, slice.width, slice.height);
      ctx.clip();
      ctx.translate(slice.stageX, slice.stageY);
      drawOverlayInSlice(ctx, slice, geo.stageWidth, geo.stageHeight);
      ctx.restore();
    }
  });

  async function canvasToSafeBytes(c: HTMLCanvasElement): Promise<{ bytes: Uint8Array; ext: string }> {
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'));
    if (blob && blob.size <= STEAM_PROFILE_GEOMETRY.STEAM_MAX_FILE_BYTES) {
      return { bytes: new Uint8Array(await blob.arrayBuffer()), ext: 'png' };
    }
    // Fallback to high-quality JPEG if ultra-tall PNG exceeds Steam's 5 MB cap
    for (const q of [0.94, 0.88, 0.80]) {
      const jpg = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', q));
      if (jpg && jpg.size <= STEAM_PROFILE_GEOMETRY.STEAM_MAX_FILE_BYTES) {
        return { bytes: new Uint8Array(await jpg.arrayBuffer()), ext: 'jpg' };
      }
    }
    const fallback = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/jpeg', 0.75));
    return { bytes: new Uint8Array(await fallback.arrayBuffer()), ext: 'jpg' };
  }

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
      const entries: ZipEntryInput[] = [];
      const finalSlices: SliceRect[] = [];
      for (const slice of geometry.slices) {
        const c = renderSliceToCanvas(slice, activeBgImg);
        const { bytes, ext } = await canvasToSafeBytes(c);
        const fname = ext === 'png' ? slice.filename : slice.filename.replace(/\.png$/, '.jpg');
        entries.push({ name: fname, data: bytes });
        finalSlices.push({ ...slice, filename: fname });
      }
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
    const c = renderSliceToCanvas(slice, activeBgImg);
    const { bytes, ext } = await canvasToSafeBytes(c);
    const fname = ext === 'png' ? slice.filename : slice.filename.replace(/\.png$/, '.jpg');
    const mime = ext === 'png' ? 'image/png' : 'image/jpeg';
    triggerBlobDownload(new Blob([bytes as BlobPart], { type: mime }), fname);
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
    params.set('y', String(Math.round(yOffset)));
    params.set('h', String(Math.round(cropHeight)));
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
    const dy = ev.clientY - dragStartY;
    const nextY = Math.max(0, Math.min(Math.max(0, bgHeight - cropHeight), Math.round(dragStartOffset - dy)));
    yOffset = nextY;
  }

  function onStagePointerUp(ev: PointerEvent) {
    if (!isDragging) return;
    isDragging = false;
    try {
      (ev.currentTarget as HTMLElement).releasePointerCapture(ev.pointerId);
    } catch {
      // Ignore
    }
  }

  onMount(async () => {
    try {
      const [catDoc, pricesDoc] = await Promise.all([
        loadDataset('data/bg_catalog_v3.json'),
        loadDataset('data/bg_prices_v3.json'),
      ]);
      const unpacked = getCfg().unpackGalleryV3(catDoc, pricesDoc);
      allBgs = unpacked && Array.isArray(unpacked.items)
        ? normalizeGalleryItems(unpacked.items, unpacked.dates, 'backgrounds')
        : [];

      // Parse optional URL hash (#bg=753/...&m=artwork&y=272&h=506)
      const hashStr = window.location.hash.replace(/^#/, '');
      const params = new URLSearchParams(hashStr);
      const reqBg = params.get('bg') || '';
      const reqMode = params.get('m') as ShowcaseModeId | null;
      const reqY = Number(params.get('y'));
      const reqH = Number(params.get('h'));

      if (reqMode && SHOWCASE_MODES.some((m) => m.id === reqMode)) mode = reqMode;
      if (Number.isFinite(reqY) && reqY >= 0) yOffset = reqY;
      if (Number.isFinite(reqH) && reqH >= 120) cropHeight = reqH;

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
    <div class="st-deck-group">
      <strong style="font-size: 13.5px;">{activeBgName}</strong>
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
  <!-- Left: Interactive Steam Profile Mockup -->
  <div class="st-sc-stage-col">
    <div
      class="st-sc-profile-frame"
      style:background-color={activeTheme.hex}
      style:background-image={activeBgSrc ? `url("${activeBgSrc}")` : 'none'}
      style:--sc-card-bg={activeTheme.cardBg}
      style:--sc-accent={activeTheme.accent}
      style:--sc-border={activeTheme.border}
    >
      <div class="st-sc-profile-inner">
        <!-- Mock Steam Profile Header -->
        <div class="st-sc-header">
          <div class="st-sc-avatar" aria-hidden="true">
            <span>ST</span>
          </div>
          <div class="st-sc-header-info">
            <div class="st-sc-username">{mockupName || 'Steam User'}</div>
            <div class="st-sc-bio">Live Steam Profile Preview &middot; Theme: {activeTheme.name}</div>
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
                <span class="st-sc-drag-hint">Drag vertically to adjust Y ({yOffset}px)</span>
              </div>
              <div
                class="st-sc-canvas-wrap"
                class:is-dragging={isDragging}
                role="slider"
                tabindex="0"
                aria-label="Vertical crop offset"
                aria-valuemin={0}
                aria-valuemax={Math.max(0, bgHeight - cropHeight)}
                aria-valuenow={yOffset}
                onpointerdown={onStagePointerDown}
                onpointermove={onStagePointerMove}
                onpointerup={onStagePointerUp}
                onpointercancel={onStagePointerUp}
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

    <!-- Individual Slice Download Strip + Upload Console Helper -->
    <div class="st-panel" style="margin-top: 10px;">
      <div class="st-deck-row" style="margin-bottom: 8px;">
        <div class="st-deck-group">
          <span style="font-weight: 600; font-size: 12.5px;">Individual Slices:</span>
          {#each geometry.slices as slice (slice.id)}
            <button
              type="button"
              class="st-btn st-btn-sm"
              disabled={!activeBgImg}
              onclick={() => void downloadSingleSlice(slice)}
              title={`Download ${slice.filename}`}
            >
              {slice.label} ({slice.width}&times;{slice.height})
            </button>
          {/each}
        </div>
      </div>

      <div class="st-sc-console-box">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 5px;">
          <span style="font-size: 12px; font-weight: 600;">
            Steam Upload Console Command (F12 &rarr; Console on
            <a href={modeDef.uploadUrl} target="_blank" rel="noopener noreferrer">Steam Artwork Upload &#8599;</a>):
          </span>
          <button type="button" class="st-btn st-btn-sm" onclick={copyConsoleSnippet}>
            {copiedSnippet ? 'Copied!' : 'Copy Snippet'}
          </button>
        </div>
        <code class="st-sc-code">{modeDef.consoleSnippet}</code>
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
        <div class="st-join" style="margin-top: 6px; width: 100%;">
          {#each [
            { id: 'all', label: 'All' },
            { id: 'dark', label: 'Dark' },
            { id: 'vibrant', label: 'Vibrant' },
            { id: 'budget', label: '<$0.15' },
          ] as m}
            <button
              type="button"
              class="st-btn st-btn-sm"
              style="flex: 1;"
              class:st-btn-primary={bgMood === m.id}
              onclick={() => { bgMood = m.id as any; }}
            >
              {m.label}
            </button>
          {/each}
        </div>

        {#if loadingCatalog}
          <p style="font-size: 12.5px; color: var(--st-text-muted); margin-top: 12px;">Loading backgrounds catalog...</p>
        {:else}
          <div class="st-sc-bg-grid">
            {#each filteredBgs as bg (bg.url)}
              <button
                type="button"
                class="st-sc-bg-card"
                class:is-active={activeBgSlug === bg.url}
                title={`${bg.name} — ${bg.game} (${currencyStore.formatUsd(bg.priceUsd)})`}
                onclick={() => void selectCatalogBg(bg)}
              >
                {#if bg.hasPos}
                  <span
                    class="st-sc-bg-sprite"
                    style:background-image={`url("${getCfg().CDN_BASE}/backgrounds/${bg.sheet}.webp?v4")`}
                    style:background-position={`-${bg.col * 256}px -${bg.row * 160}px`}
                  ></span>
                {:else if bg.img}
                  <img
                    src={`${getCfg().STEAM_ECON_BASE}${bg.img}/256fx160f`}
                    alt={bg.name}
                    loading="lazy"
                    decoding="async"
                  />
                {:else}
                  <span class="st-sc-bg-sprite"></span>
                {/if}
                <span class="st-sc-bg-meta">
                  <span class="st-sc-bg-name">{bg.name}</span>
                  <span class="st-sc-bg-price">{currencyStore.formatUsd(bg.priceUsd)}</span>
                </span>
              </button>
            {/each}
          </div>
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
            if (def) cropHeight = Math.min(def.defaultHeight, Math.max(120, bgHeight - yOffset));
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
              onclick={() => { yOffset = Math.min(preset.y, Math.max(0, bgHeight - cropHeight)); }}
            >
              {preset.label}
            </button>
          {/each}
        </div>

        <label class="st-sc-field-label" for="st-sc-y" style="margin-top: 10px;">
          Y-Offset: <strong>{yOffset}px</strong>
        </label>
        <input
          id="st-sc-y"
          type="range"
          min="0"
          max={Math.max(0, bgHeight - 120)}
          bind:value={yOffset}
          style="width: 100%;"
        />

        <label class="st-sc-field-label" for="st-sc-h" style="margin-top: 10px;">
          Showcase Height: <strong>{cropHeight}px</strong>
        </label>
        <input
          id="st-sc-h"
          type="range"
          min="140"
          max={Math.max(140, Math.min(960, bgHeight - yOffset))}
          bind:value={cropHeight}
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
            { id: 'brackets', label: 'Neon Brackets' },
            { id: 'bottom-fade', label: 'Bottom Fade' },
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
          Gap-Bridging Text Overlay (optional)
        </label>
        <input
          id="st-sc-text"
          type="text"
          class="st-input"
          style="width: 100%;"
          placeholder="e.g. WELCOME TO MY PROFILE"
          bind:value={overlay.text}
        />

        <label class="st-sc-field-label" for="st-sc-fsize" style="margin-top: 10px;">
          Font Size: <strong>{overlay.fontSize}px</strong>
        </label>
        <input id="st-sc-fsize" type="range" min="18" max="96" bind:value={overlay.fontSize} style="width: 100%;" />

        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 8px;">
          <div>
            <label class="st-sc-field-label" for="st-sc-col">Text Color</label>
            <input id="st-sc-col" type="color" bind:value={overlay.color} style="width: 100%; height: 30px;" />
          </div>
          <div>
            <label class="st-sc-field-label" for="st-sc-glow">Glow Color</label>
            <input id="st-sc-glow" type="color" bind:value={overlay.glowColor} style="width: 100%; height: 30px;" />
          </div>
        </div>

        <label class="st-sc-field-label" for="st-sc-tx" style="margin-top: 8px;">
          Horizontal Position: <strong>{overlay.xPercent}%</strong>
        </label>
        <input id="st-sc-tx" type="range" min="10" max="90" bind:value={overlay.xPercent} style="width: 100%;" />

        <label class="st-sc-field-label" for="st-sc-ty" style="margin-top: 8px;">
          Vertical Position: <strong>{overlay.yPercent}%</strong>
        </label>
        <input id="st-sc-ty" type="range" min="10" max="90" bind:value={overlay.yPercent} style="width: 100%;" />
      </div>
    {:else}
      <div class="st-sc-tab-body">
        <div style="font-size: 12px; color: var(--st-text-muted); margin-bottom: 8px;">
          Color-matched from 88,000+ Steam emoticons. Click any icon to copy its <code>:code:</code>.
        </div>

        {#if loadingEmotes}
          <p style="font-size: 12.5px; color: var(--st-text-muted);">Loading emoticons catalog...</p>
        {:else if matchedEmotes.length > 0}
          <div class="st-sc-emote-grid">
            {#each matchedEmotes as em (em.url)}
              {@const code = `:${em.name.replace(/^:+|:+$/g, '')}:`}
              <button
                type="button"
                class="st-sc-emote-btn"
                title={`${code} — ${em.game} (${currencyStore.formatUsd(em.priceUsd)})`}
                onclick={() => void copyEmoteCode(code)}
              >
                <img
                  src={`https://emotes.steam.tools/${encodeURIComponent(em.name.replace(/^:+|:+$/g, ''))}`}
                  alt={code}
                  width="24"
                  height="24"
                  loading="lazy"
                />
                <span>{copiedEmote === code ? 'Copied!' : currencyStore.formatUsd(em.priceUsd)}</span>
              </button>
            {/each}
          </div>

          {#if emoteDividerBar}
            <div style="margin-top: 10px;">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
                <span class="st-sc-field-label" style="margin: 0;">Info-Box Emote Divider</span>
                <button
                  type="button"
                  class="st-btn st-btn-sm"
                  onclick={() => void copyEmoteCode(emoteDividerBar)}
                >
                  {copiedEmote === emoteDividerBar ? 'Copied!' : 'Copy Bar'}
                </button>
              </div>
              <code class="st-sc-code" style="font-size: 11px;">{emoteDividerBar}</code>
            </div>
          {/if}
        {/if}
      </div>
    {/if}
  </aside>
</div>

<style>
  .st-sc-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 340px;
    gap: 12px;
    align-items: start;
  }

  .st-sc-profile-frame {
    position: relative;
    border-radius: 6px;
    overflow: hidden;
    border: 1px solid var(--st-border);
    background-position: center top;
    background-repeat: no-repeat;
    background-size: cover;
    padding: 16px 14px 20px;
  }

  .st-sc-profile-inner {
    max-width: 820px;
    margin: 0 auto;
    background: var(--sc-card-bg, rgba(22, 32, 45, 0.86));
    border: 1px solid var(--sc-border, rgba(102, 192, 244, 0.28));
    border-radius: 5px;
    padding: 12px;
    color: #e5ecf4;
    backdrop-filter: blur(4px);
  }

  .st-sc-header {
    display: flex;
    align-items: center;
    gap: 12px;
    padding-bottom: 12px;
    margin-bottom: 12px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  }

  .st-sc-avatar {
    width: 62px;
    height: 62px;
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
    font-size: 18px;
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
    background: rgba(0, 0, 0, 0.38);
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 4px;
    padding: 8px;
  }

  .st-sc-showcase-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11.5px;
    color: rgba(229, 236, 244, 0.82);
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
    background: rgba(0, 0, 0, 0.35);
    min-height: 160px;
  }

  .st-sc-canvas-wrap.is-dragging {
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

  .st-sc-sidebar {
    position: sticky;
    top: 10px;
  }

  .st-sc-tabs {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 4px;
    margin-bottom: 10px;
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
    margin-top: 8px;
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

  .st-sc-bg-card img,
  .st-sc-bg-sprite {
    width: 100%;
    aspect-ratio: 16 / 10;
    object-fit: cover;
    display: block;
    background-color: #14181f;
    background-repeat: no-repeat;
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

  @media (max-width: 960px) {
    .st-sc-layout {
      grid-template-columns: 1fr;
    }
    .st-sc-sidebar {
      position: static;
    }
  }

  @media (max-width: 680px) {
    .st-sc-body {
      grid-template-columns: 1fr;
    }
    .st-sc-right {
      display: none;
    }
  }
</style>
