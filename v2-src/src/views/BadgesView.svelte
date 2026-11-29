<script lang="ts">
  import { onMount } from 'svelte';
  import {
    apiRequestWithFailover,
    getCfg,
    loadDataset,
  } from '../lib/bridge.ts';
  import {
    computeLevelCraftPlan,
    computeLevelMilestones,
    type BadgeCraftMode,
  } from '../lib/badges-logic.ts';
  import {
    buildCardSetRows,
    type CardSetRow,
    type RawSetDataDoc,
  } from '../lib/cards-logic.ts';
  import { currencyStore } from '../lib/currency.svelte.ts';
  import { extractSteamIdentifier } from '../lib/games-logic.ts';

  let loading = $state(true);
  let loadError = $state('');
  let allRows = $state<CardSetRow[]>([]);
  let totalSetsCount = $state(0);

  let currentLevel = $state(10);
  let targetLevel = $state(50);
  let mode = $state<BadgeCraftMode>('normal');
  let minQty = $state(10);
  let activeTab = $state<'plan' | 'milestones'>('plan');
  let searchQuery = $state('');

  let steamInput = $state('');
  let loadingUser = $state(false);
  let userStatus = $state('');
  let loadedUserName = $state('');
  let ownedBadges = $state<Map<string, number>>(new Map());

  let plan = $derived.by(() =>
    computeLevelCraftPlan(allRows, {
      currentLevel,
      targetLevel,
      mode,
      minQty,
      ownedBadges: ownedBadges.size > 0 ? ownedBadges : undefined,
      maxRows: 500,
    }),
  );

  let milestones = $derived.by(() =>
    computeLevelMilestones(allRows, {
      mode,
      minQty,
      ownedBadges: ownedBadges.size > 0 ? ownedBadges : undefined,
    }),
  );

  let visiblePlanRows = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return plan.rows;
    return plan.rows.filter(
      (r) => r.game.toLowerCase().includes(q) || r.appid.includes(q),
    );
  });

  function formatMoney(usd: number): string {
    return currencyStore.formatUsd(usd);
  }

  function applyTargetPreset(lvl: number) {
    if (lvl <= currentLevel) {
      currentLevel = Math.max(0, lvl - 10);
    }
    targetLevel = lvl;
    activeTab = 'plan';
  }

  async function loadSteamBadges() {
    const id = extractSteamIdentifier(steamInput);
    if (!id) {
      userStatus = 'Enter a SteamID64, custom URL, or profile link.';
      return;
    }
    loadingUser = true;
    userStatus = `Loading badges for ${id}...`;
    try {
      const cfg = getCfg();
      const resp = await apiRequestWithFailover(
        '/info',
        { method: 'GET', params: { user: id, badges: '1' } },
        { preferredBase: cfg.GAMES_API_BASE },
      );
      const data = resp?.data || {};
      const badgesMap = new Map<string, number>();

      // Handle both array and object badge formats returned by /info
      const rawBadges = data.badges || data.response?.badges || [];
      if (Array.isArray(rawBadges)) {
        for (const b of rawBadges) {
          const appid = String(b?.appid || '');
          const lvl = Number(b?.level || 0);
          if (!appid || lvl <= 0) continue;
          const isFoil = Number(b?.border_color || 0) === 1;
          badgesMap.set(`${appid}:${isFoil ? 'f' : 'n'}`, lvl);
        }
      } else if (rawBadges && typeof rawBadges === 'object') {
        for (const [appid, lvlVal] of Object.entries(rawBadges)) {
          if (typeof lvlVal === 'number' && lvlVal > 0) {
            badgesMap.set(`${appid}:n`, lvlVal);
          } else if (lvlVal && typeof lvlVal === 'object') {
            const normal = Number((lvlVal as any).normal || (lvlVal as any).level || 0);
            const foil = Number((lvlVal as any).foil || 0);
            if (normal > 0) badgesMap.set(`${appid}:n`, normal);
            if (foil > 0) badgesMap.set(`${appid}:f`, foil);
          }
        }
      }

      const steamLevel = Number(data.player_level ?? data.response?.player_level ?? data.level ?? NaN);
      if (Number.isFinite(steamLevel) && steamLevel >= 0) {
        currentLevel = steamLevel;
        if (targetLevel <= steamLevel) {
          targetLevel = Math.ceil((steamLevel + 10) / 10) * 10;
        }
      }

      ownedBadges = badgesMap;
      loadedUserName = String(data.personaname || data.name || id);
      userStatus = `Loaded ${badgesMap.size.toLocaleString()} crafted badge(s)${Number.isFinite(steamLevel) ? ` · Steam Lv ${steamLevel}` : ''}.`;
    } catch (err: any) {
      userStatus = err?.data?.error || err?.message || 'Could not load badges (profile may be private).';
    } finally {
      loadingUser = false;
    }
  }

  function clearSteamBadges() {
    ownedBadges = new Map();
    loadedUserName = '';
    userStatus = '';
    steamInput = '';
  }

  function exportShoppingList() {
    const header = 'Rank,AppID,Game,Type,CardsPerSet,SetPrice,Crafts,Subtotal,CumSets,CumLevel,CumCost,MarketURL';
    const lines = plan.rows.map((r) => {
      const safeName = `"${r.game.replace(/"/g, '""')}"`;
      const mkt = `https://steamcommunity.com/market/search?category_753_Game%5B%5D=tag_app_${r.appid}&category_753_cardborder%5B%5D=${r.foil ? 'tag_cardborder_1' : 'tag_cardborder_0'}&appid=753`;
      return [
        r.rank,
        r.appid,
        safeName,
        r.foil ? 'Foil' : 'Normal',
        r.cardCount,
        currencyStore.formatUsd(r.priceSet, { noCurrency: true }),
        r.craftsToBuy,
        currencyStore.formatUsd(r.subtotal, { noCurrency: true }),
        r.cumSets,
        r.cumLevel,
        currencyStore.formatUsd(r.cumCost, { noCurrency: true }),
        mkt,
      ].join(',');
    });
    getCfg().openTextExportDialog({
      title: `Level ${plan.currentLevel} → ${plan.targetLevel} Badge Shopping List (${plan.rows.length} games)`,
      filename: `steam-level-${plan.currentLevel}-to-${plan.targetLevel}.csv`,
      text: [header, ...lines].join('\n'),
    });
  }

  onMount(async () => {
    try {
      const rawDoc = (await loadDataset('data/set_data.json')) as RawSetDataDoc;
      const built = buildCardSetRows(rawDoc);
      allRows = built.rows;
      totalSetsCount = built.rows.length;
    } catch (err: any) {
      loadError = err?.message || 'Failed to load live card set prices from CDN.';
    } finally {
      loading = false;
    }
  });
</script>

<section class="st-panel" aria-label="Steam Badge and Level Cost Calculator">
  <!-- Row 1: Level calculator inputs -->
  <div class="st-deck-row">
    <div class="st-deck-group">
      <span class="st-pill" style="font-weight: 600; background: var(--st-surface-alt);">
        Preview &middot; Unlisted
      </span>
      <label for="st-lvl-cur" style="font-weight: 600;">Level:</label>
      <input
        id="st-lvl-cur"
        type="number"
        class="st-input"
        style="width: 74px;"
        min="0"
        max="5000"
        bind:value={currentLevel}
      />
      <span style="color: var(--st-text-muted);">&rarr;</span>
      <label class="st-visually-hidden" for="st-lvl-tgt">Target level</label>
      <input
        id="st-lvl-tgt"
        type="number"
        class="st-input"
        style="width: 78px;"
        min="1"
        max="5000"
        bind:value={targetLevel}
      />
      <div class="st-join" role="group" aria-label="Target level presets">
        {#each [30, 50, 100, 200] as preset}
          <button
            type="button"
            class="st-btn st-btn-sm"
            class:st-btn-primary={targetLevel === preset}
            onclick={() => applyTargetPreset(preset)}
          >
            Lv {preset}
          </button>
        {/each}
      </div>
    </div>

    <div class="st-deck-group">
      <label for="st-badge-mode">Type:</label>
      <select id="st-badge-mode" class="st-select" bind:value={mode}>
        <option value="normal">Normal (max 5/game)</option>
        <option value="both">Normal + Foil</option>
        <option value="foil">Foil only (1/game)</option>
      </select>

      <label for="st-badge-qty">Min Stock:</label>
      <select id="st-badge-qty" class="st-select" bind:value={minQty}>
        <option value={0}>Any</option>
        <option value={10}>10+ listings</option>
        <option value={50}>50+ listings</option>
        <option value={100}>100+ listings</option>
      </select>
    </div>
  </div>

  <!-- Row 2: Optional Steam Profile (skip already crafted badges) -->
  <form
    class="st-deck-row"
    onsubmit={(e) => {
      e.preventDefault();
      void loadSteamBadges();
    }}
  >
    <div class="st-deck-group">
      <label for="st-badge-user" style="font-weight: 600;">Skip Crafted:</label>
      <div class="st-join">
        <input
          id="st-badge-user"
          type="text"
          class="st-input"
          style="width: min(220px, 50vw);"
          placeholder="Optional SteamID64 or vanity URL"
          bind:value={steamInput}
        />
        <button type="submit" class="st-btn st-btn-sm" disabled={loadingUser}>
          {loadingUser ? 'Loading...' : 'Load Badges'}
        </button>
      </div>
      {#if loadedUserName}
        <span class="st-pill">
          {loadedUserName} ({ownedBadges.size} badges)
        </span>
        <button type="button" class="st-btn st-btn-sm" onclick={clearSteamBadges}>Clear</button>
      {/if}
      {#if userStatus}
        <span style="font-size: 12px; color: var(--st-text-muted);">{userStatus}</span>
      {/if}
    </div>

    <div class="st-deck-group">
      <div class="st-join" role="tablist" aria-label="Badge calculator views">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'plan'}
          class="st-btn st-btn-sm"
          class:st-btn-primary={activeTab === 'plan'}
          onclick={() => { activeTab = 'plan'; }}
        >
          Shopping List ({plan.rows.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'milestones'}
          class="st-btn st-btn-sm"
          class:st-btn-primary={activeTab === 'milestones'}
          onclick={() => { activeTab = 'milestones'; }}
        >
          Level Leaderboard
        </button>
      </div>
      {#if activeTab === 'plan' && plan.rows.length > 0}
        <button type="button" class="st-btn st-btn-sm" onclick={exportShoppingList}>
          Export CSV
        </button>
      {/if}
    </div>
  </form>

  <!-- Summary KPI strip -->
  <div class="st-badge-kpis">
    <div class="st-badge-kpi">
      <div class="st-badge-kpi-label">XP &amp; Sets Needed</div>
      <div class="st-badge-kpi-val">{plan.setsNeeded.toLocaleString()} sets</div>
      <div class="st-badge-kpi-sub">{plan.xpNeeded.toLocaleString()} XP (Lv {plan.currentLevel} &rarr; Lv {plan.targetLevel})</div>
    </div>
    <div class="st-badge-kpi">
      <div class="st-badge-kpi-label">Estimated Min Cost</div>
      <div class="st-badge-kpi-val">{loading ? '—' : formatMoney(plan.totalCost)}</div>
      <div class="st-badge-kpi-sub">
        {#if plan.shortfallSets > 0}
          Short by {plan.shortfallSets.toLocaleString()} sets (lower Min Stock)
        {:else}
          Live cheapest sets across {totalSetsCount.toLocaleString()} sets
        {/if}
      </div>
    </div>
    <div class="st-badge-kpi">
      <div class="st-badge-kpi-label">Avg Cost / 100 XP</div>
      <div class="st-badge-kpi-val">{loading ? '—' : formatMoney(plan.avgCostPerSet)}</div>
      <div class="st-badge-kpi-sub">
        {plan.setsFulfilled > 0 ? `${formatMoney(plan.totalCost / Math.max(1, plan.targetLevel - plan.currentLevel))} / level avg` : 'Enter a higher target level'}
      </div>
    </div>
    <div class="st-badge-kpi">
      <div class="st-badge-kpi-label">Games &amp; Cards</div>
      <div class="st-badge-kpi-val">{plan.gamesCount.toLocaleString()} games</div>
      <div class="st-badge-kpi-sub">{plan.totalCards.toLocaleString()} total cards to buy</div>
    </div>
  </div>
</section>

{#if loadError}
  <div class="st-alert is-danger" role="alert">
    <span>{loadError}</span>
  </div>
{/if}

{#if activeTab === 'plan'}
  <div class="st-panel" style="padding: 0;">
    <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border-bottom: 1px solid var(--st-border); flex-wrap: wrap;">
      <input
        type="search"
        class="st-input"
        style="width: min(260px, 65vw);"
        placeholder="Filter shopping list by game or AppID..."
        aria-label="Filter shopping list"
        bind:value={searchQuery}
      />
      <span style="font-size: 12px; color: var(--st-text-muted);">
        Showing {visiblePlanRows.length.toLocaleString()} of {plan.rows.length.toLocaleString()} cheapest games (sorted by lowest set price)
      </span>
    </div>

    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="st-table-region" role="region" aria-label="Cheapest Badge Sets Shopping List" tabindex="0">
      <table class="st-table" class:is-empty={visiblePlanRows.length === 0}>
        <thead>
          <tr>
            <th class="st-cell-right" style="width: 52px;">#</th>
            <th class="st-cell-left">Game</th>
            <th class="st-cell-center" style="width: 96px;">Links</th>
            <th class="st-cell-right" style="width: 68px;">Cards</th>
            <th class="st-cell-right" style="width: 86px;">Set Price</th>
            <th class="st-cell-center" style="width: 72px;">Crafts</th>
            <th class="st-cell-right" style="width: 92px;">Subtotal</th>
            <th class="st-cell-center" style="width: 86px;">Cum. Lv</th>
            <th class="st-cell-right" style="width: 98px;">Cum. Cost</th>
          </tr>
        </thead>
        <tbody>
          {#if loading}
            <tr>
              <td colspan="9" class="st-cell-center" style="padding: 28px 16px; color: var(--st-text-muted);">
                Loading live trading card set prices...
              </td>
            </tr>
          {:else if visiblePlanRows.length === 0}
            <tr>
              <td colspan="9" class="st-cell-center" style="padding: 28px 16px; color: var(--st-text-muted);">
                {plan.setsNeeded === 0
                  ? 'Set a Target Level higher than your Current Level to build a crafting plan.'
                  : 'No matching games found for the current filters.'}
              </td>
            </tr>
          {:else}
            {#each visiblePlanRows as row (`${row.appid}-${row.foil ? 'f' : 'n'}`)}
              <tr>
                <td class="st-cell-right" style="color: var(--st-text-muted);">{row.rank}</td>
                <td class="st-cell-left">
                  <span>{row.game}</span>
                  {#if row.foil}
                    <span class="st-pill" style="margin-left: 5px; font-size: 10px; padding: 1px 5px;">Foil</span>
                  {/if}
                </td>
                <td class="st-cell-center" style="font-size: 11.5px; white-space: nowrap;">
                  <a
                    href={`https://steamcommunity.com/my/gamecards/${row.appid}/${row.foil ? '?border=1' : ''}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Steam Badge page"
                  >[B]</a>
                  <a
                    href={`https://steamcommunity.com/market/search?category_753_Game%5B%5D=tag_app_${row.appid}&category_753_cardborder%5B%5D=${row.foil ? 'tag_cardborder_1' : 'tag_cardborder_0'}&appid=753`}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Steam Market cards"
                  >[M]</a>
                  <a
                    href={`https://store.steampowered.com/app/${row.appid}/`}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Steam Store page"
                  >[S]</a>
                </td>
                <td class="st-cell-right">{row.cardCount}</td>
                <td class="st-cell-right">{formatMoney(row.priceSet)}</td>
                <td class="st-cell-center" title={row.alreadyCrafted > 0 ? `Already Lv ${row.alreadyCrafted}/${row.maxCrafts}` : `Max ${row.maxCrafts} crafts`}>
                  &times;{row.craftsToBuy}
                </td>
                <td class="st-cell-right" style="font-weight: 600;">{formatMoney(row.subtotal)}</td>
                <td class="st-cell-center">Lv {row.cumLevel}</td>
                <td class="st-cell-right" style="color: var(--st-text-muted);">{formatMoney(row.cumCost)}</td>
              </tr>
            {/each}
          {/if}
        </tbody>
      </table>
    </div>
  </div>
{:else}
  <div class="st-panel" style="padding: 0;">
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="st-table-region" role="region" aria-label="Steam Level Cost Leaderboard" tabindex="0">
      <table class="st-table">
        <thead>
          <tr>
            <th class="st-cell-left">Target Milestone</th>
            <th class="st-cell-right">Total XP</th>
            <th class="st-cell-right">Sets Needed (from Lv 0)</th>
            <th class="st-cell-right">Live Min Cost</th>
            <th class="st-cell-right">Avg / Set (100 XP)</th>
            <th class="st-cell-center" style="width: 110px;">Action</th>
          </tr>
        </thead>
        <tbody>
          {#each milestones as m (m.level)}
            <tr>
              <td class="st-cell-left" style="font-weight: 600;">Steam Level {m.level}</td>
              <td class="st-cell-right">{m.totalXp.toLocaleString()} XP</td>
              <td class="st-cell-right">{m.totalSets.toLocaleString()} sets</td>
              <td class="st-cell-right" style="font-weight: 600;">
                {loading ? '—' : (m.achievable ? formatMoney(m.totalCost) : 'Insufficient sets')}
              </td>
              <td class="st-cell-right" style="color: var(--st-text-muted);">
                {loading || !m.achievable ? '—' : formatMoney(m.avgCostPerSet)}
              </td>
              <td class="st-cell-center">
                <button
                  type="button"
                  class="st-btn st-btn-sm"
                  onclick={() => {
                    currentLevel = 0;
                    targetLevel = m.level;
                    activeTab = 'plan';
                  }}
                >
                  Plan 0 &rarr; {m.level}
                </button>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </div>
{/if}

<style>
  .st-badge-kpis {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
    margin-top: 10px;
  }

  .st-badge-kpi {
    padding: 8px 10px;
    border-radius: 5px;
    background: var(--st-surface-alt);
    border: 1px solid var(--st-border);
  }

  .st-badge-kpi-label {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--st-text-muted);
  }

  .st-badge-kpi-val {
    font-size: 18px;
    font-weight: 700;
    margin-top: 2px;
    color: var(--st-text);
  }

  .st-badge-kpi-sub {
    font-size: 11.5px;
    color: var(--st-text-muted);
    margin-top: 2px;
  }

  @media (max-width: 780px) {
    .st-badge-kpis {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>
