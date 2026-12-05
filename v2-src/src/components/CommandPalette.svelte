<script lang="ts">
  import { onMount } from 'svelte';
  import { currencyStore } from '../lib/currency.svelte.ts';
  import { extractSteamIdentifier } from '../lib/games-logic.ts';
  import { routerStore, type RouteId } from '../lib/router.svelte.ts';
  import { themeStore } from '../lib/theme.svelte.ts';
  import { enhanceModalDialog } from '../lib/dialog.ts';

  let { onOpenFeedback }: { onOpenFeedback?: () => void } = $props();

  interface PaletteItem {
    id: string;
    group: string;
    label: string;
    hint?: string;
    accent?: string;
    keywords: string;
    run: () => void;
  }

  let dialogEl = $state<HTMLDialogElement | null>(null);
  let inputEl = $state<HTMLInputElement | null>(null);
  let open = $state(false);
  let query = $state('');
  let activeIdx = $state(0);

  $effect(() => {
    if (!dialogEl) return;
    if (open && !dialogEl.open) {
      dialogEl.returnValue = '';
      dialogEl.showModal();
      queueMicrotask(() => {
        inputEl?.focus();
        inputEl?.select();
      });
    } else if (!open && dialogEl.open) {
      dialogEl.close();
    }
  });

  function closePalette() {
    open = false;
    query = '';
    activeIdx = 0;
  }

  function openRoute(route: RouteId) {
    closePalette();
    routerStore.navigate(route);
  }

  function openUrlWithHash(path: string, hash: string) {
    closePalette();
    window.location.href = `${path}#${encodeURIComponent(hash)}`;
  }

  let detectedSteamId = $derived.by(() => {
    const raw = query.trim();
    if (!raw) return '';
    if (/steamcommunity\.com\/(profiles|id)\//i.test(raw)) {
      return extractSteamIdentifier(raw);
    }
    if (/^\d{15,20}$/.test(raw)) {
      return raw;
    }
    return '';
  });

  let allItems = $derived.by((): PaletteItem[] => {
    const items: PaletteItem[] = [];

    if (detectedSteamId) {
      const sid = detectedSteamId;
      items.push(
        {
          id: `steam-iv-${sid}`,
          group: 'Steam Profile',
          label: `Inspect "${sid}" in Item Value Sorter`,
          hint: 'Steam inventory',
          accent: 'var(--st-color-itemvalue)',
          keywords: sid,
          run: () => openUrlWithHash('/itemvalue/', `${sid}-753`),
        },
        {
          id: `steam-games-${sid}`,
          group: 'Steam Profile',
          label: `Load "${sid}" in Games Filter`,
          hint: 'Shared games',
          accent: 'var(--st-color-games)',
          keywords: sid,
          run: () => openUrlWithHash('/games/', sid),
        },
        {
          id: `steam-profile-${sid}`,
          group: 'Steam Profile',
          label: `Open Steam Community Profile (${sid})`,
          hint: 'External',
          keywords: sid,
          run: () => {
            closePalette();
            const isNum = /^\d{15,20}$/.test(sid);
            window.open(
              isNum
                ? `https://steamcommunity.com/profiles/${sid}`
                : `https://steamcommunity.com/id/${encodeURIComponent(sid)}`,
              '_blank',
              'noopener,noreferrer',
            );
          },
        },
      );
    }

    items.push(
      {
        id: 'nav-hub',
        group: 'Tools',
        label: 'Steam Tools Hub',
        hint: '/',
        keywords: 'home hub start index',
        run: () => openRoute('hub'),
      },
      {
        id: 'nav-itemvalue',
        group: 'Tools',
        label: 'Item Value Sorter',
        hint: '/itemvalue/',
        accent: 'var(--st-color-itemvalue)',
        keywords: 'item value inventory price cs2 tf2 dota rust pubg',
        run: () => openRoute('itemvalue'),
      },
      {
        id: 'nav-cards',
        group: 'Tools',
        label: 'Trading Cards Set Prices',
        hint: '/cards/',
        accent: 'var(--st-color-cards)',
        keywords: 'trading cards stc set badge booster price',
        run: () => openRoute('cards'),
      },
      {
        id: 'nav-mosaticon',
        group: 'Tools',
        label: 'Mosaticon Generator',
        hint: '/mosaticon/',
        accent: 'var(--st-color-mosaticon)',
        keywords: 'mosaticon mosaic pixel art emoticon',
        run: () => openRoute('mosaticon'),
      },
      {
        id: 'nav-emoticons',
        group: 'Tools',
        label: 'Emoticons Gallery',
        hint: '/emoticons/',
        accent: 'var(--st-color-emotes)',
        keywords: 'emoticons emotes gallery color',
        run: () => openRoute('emoticons'),
      },
      {
        id: 'nav-backgrounds',
        group: 'Tools',
        label: 'Profile Backgrounds Gallery',
        hint: '/backgrounds/',
        accent: 'var(--st-color-bgs)',
        keywords: 'backgrounds profile wallpaper gallery color',
        run: () => openRoute('backgrounds'),
      },
      {
        id: 'nav-showcase',
        group: 'Tools',
        label: 'Steam Showcase & Artwork Cropper',
        hint: '/showcase/',
        accent: '#E5954A',
        keywords: 'showcase artwork cropper steam design profile background slice workshop',
        run: () => openRoute('showcase'),
      },
      {
        id: 'nav-games',
        group: 'Tools',
        label: 'Shared Games Filter',
        hint: '/games/',
        accent: 'var(--st-color-games)',
        keywords: 'games filter friends coop multiplayer randomizer',
        run: () => openRoute('games'),
      },
      {
        id: 'act-theme',
        group: 'Actions',
        label: `Switch Theme (currently ${themeStore.effectiveScheme})`,
        hint: 'Light / Dark',
        keywords: 'theme dark light mode appearance color scheme',
        run: () => {
          themeStore.toggle();
          closePalette();
        },
      },
      {
        id: 'act-feedback',
        group: 'Actions',
        label: 'Report a Bug / Send Feedback',
        hint: 'Sentry',
        keywords: 'feedback bug report contact issue',
        run: () => {
          closePalette();
          onOpenFeedback?.();
        },
      },
      {
        id: 'act-classic',
        group: 'Actions',
        label: 'Open Classic v1 Interface',
        hint: '/v1/',
        keywords: 'classic v1 legacy old',
        run: () => {
          closePalette();
          window.location.href = routerStore.getClassicUrl(routerStore.currentRoute);
        },
      },
    );

    const qTrim = query.trim().toLowerCase();
    if (qTrim.length >= 2) {
      currencyStore.currencies.forEach((cur, idx) => {
        if (cur.name.toLowerCase().includes(qTrim) || 'currency'.startsWith(qTrim)) {
          items.push({
            id: `cur-${cur.name}`,
            group: 'Currency',
            label: `Switch currency to ${cur.name}`,
            hint: idx === currencyStore.curIndex ? 'Active' : cur.symbolFormat || '',
            keywords: `currency ${cur.name} ${cur.symbolFormat || ''}`,
            run: () => {
              currencyStore.setCurrency(idx);
              closePalette();
            },
          });
        }
      });
    }

    return items;
  });

  let filteredItems = $derived.by(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allItems;
    if (detectedSteamId) {
      const profileMatches = allItems.filter((i) => i.group === 'Steam Profile');
      if (profileMatches.length > 0) return profileMatches;
    }
    return allItems.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.keywords.toLowerCase().includes(q) ||
        i.group.toLowerCase().includes(q),
    );
  });

  $effect(() => {
    if (activeIdx >= filteredItems.length) {
      activeIdx = Math.max(0, filteredItems.length - 1);
    }
  });

  function handleKeydown(ev: KeyboardEvent) {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
      ev.preventDefault();
      open = !open;
      if (!open) {
        query = '';
        activeIdx = 0;
      }
      return;
    }
    if (!open) return;
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      if (filteredItems.length > 0) {
        activeIdx = (activeIdx + 1) % filteredItems.length;
      }
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (filteredItems.length > 0) {
        activeIdx = (activeIdx - 1 + filteredItems.length) % filteredItems.length;
      }
    } else if (ev.key === 'Enter' && filteredItems[activeIdx]) {
      ev.preventDefault();
      filteredItems[activeIdx].run();
    }
  }

  onMount(() => {
    window.addEventListener('keydown', handleKeydown);
    return () => window.removeEventListener('keydown', handleKeydown);
  });
</script>

<dialog
  class="st-dialog st-cmd-dialog"
  closedby="any"
  aria-label="Command palette"
  bind:this={dialogEl}
  use:enhanceModalDialog
  onclose={closePalette}
>
  <div class="st-cmd-head">
    <input
      bind:this={inputEl}
      type="search"
      class="st-cmd-input"
      placeholder="Jump to tool, switch currency (EUR, GBP...), or paste SteamID64 / profile URL..."
      autocomplete="off"
      spellcheck="false"
      bind:value={query}
    />
    <kbd class="st-kbd">ESC</kbd>
  </div>

  <div class="st-cmd-list" role="listbox" aria-label="Commands">
    {#if filteredItems.length === 0}
      <div class="st-cmd-empty">No matching tools, currencies, or actions.</div>
    {:else}
      {#each filteredItems as item, idx (item.id)}
        <button
          type="button"
          role="option"
          aria-selected={idx === activeIdx}
          class="st-cmd-item"
          class:is-active={idx === activeIdx}
          onmouseenter={() => { activeIdx = idx; }}
          onclick={() => item.run()}
        >
          <span class="st-cmd-item-left">
            {#if item.accent}
              <span class="st-nav-dot" style:background={item.accent} aria-hidden="true"></span>
            {/if}
            <span class="st-cmd-group">{item.group}</span>
            <span class="st-cmd-label">{item.label}</span>
          </span>
          {#if item.hint}
            <span class="st-cmd-hint">{item.hint}</span>
          {/if}
        </button>
      {/each}
    {/if}
  </div>

  <div class="st-cmd-foot">
    <span><kbd class="st-kbd">&uarr;&darr;</kbd> Navigate</span>
    <span><kbd class="st-kbd">&crarr;</kbd> Open</span>
    <span><kbd class="st-kbd">Ctrl+K</kbd> Toggle</span>
  </div>
</dialog>
