<script lang="ts">
  import type { Component } from 'svelte';
  import AppShell from './components/AppShell.svelte';
  import { ensureConfigLoaded } from './lib/bridge.ts';
  import { routerStore, type RouteId } from './lib/router.svelte.ts';

  const viewLoaders: Record<RouteId, () => Promise<{ default: Component }>> = {
    hub: () => import('./views/HubView.svelte'),
    cards: () => import('./views/CardsView.svelte'),
    emoticons: () => import('./views/EmoticonsView.svelte'),
    backgrounds: () => import('./views/BackgroundsView.svelte'),
    games: () => import('./views/GamesView.svelte'),
    mosaticon: () => import('./views/MosaticonView.svelte'),
    itemvalue: () => import('./views/ItemValueView.svelte'),
    showcase: () => import('./views/ShowcaseView.svelte'),
  };

  async function loadView(
    loader: () => Promise<{ default?: Component } | undefined>,
  ): Promise<Component> {
    if (typeof window !== 'undefined' && !window.STEAMTOOLS_CONFIG) {
      await ensureConfigLoaded();
    }
    const mod = await loader();
    if (!mod?.default) {
      throw new Error('View module unavailable (stale build or interrupted load)');
    }
    return mod.default;
  }

  let activeViewPromise = $derived(
    loadView(viewLoaders[routerStore.currentRoute] || viewLoaders.hub),
  );
</script>

<AppShell>
  {#await activeViewPromise}
    <div class="st-panel" style="text-align: center; padding: 36px 16px; color: var(--st-text-muted);">
      Loading view...
    </div>
  {:then ActiveView}
    <ActiveView />
  {:catch err}
    <div class="st-alert is-danger" role="alert">
      <span>Failed to load view: {err?.message || 'Unknown error'}</span>
      <button
        type="button"
        class="st-btn st-btn-sm"
        onclick={() => {
          if (typeof window !== 'undefined') window.location.reload();
        }}
      >
        Reload page
      </button>
    </div>
  {/await}
</AppShell>
