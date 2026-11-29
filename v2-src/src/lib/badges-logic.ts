import type { CardSetRow } from './cards-logic.ts';

export type BadgeCraftMode = 'normal' | 'both' | 'foil';

export interface CraftPlanRow {
  rank: number;
  appid: string;
  game: string;
  foil: boolean;
  cardCount: number;
  qtyAvg: number;
  priceSet: number;
  alreadyCrafted: number;
  maxCrafts: number;
  craftsToBuy: number;
  subtotal: number;
  cumSets: number;
  cumXp: number;
  cumLevel: number;
  cumCost: number;
}

export interface LevelCraftPlan {
  currentLevel: number;
  targetLevel: number;
  currentXp: number;
  targetXp: number;
  xpNeeded: number;
  setsNeeded: number;
  setsFulfilled: number;
  shortfallSets: number;
  totalCost: number;
  avgCostPerSet: number;
  gamesCount: number;
  totalCards: number;
  rows: CraftPlanRow[];
}

export interface LevelMilestoneRow {
  level: number;
  totalXp: number;
  totalSets: number;
  totalCost: number;
  avgCostPerSet: number;
  achievable: boolean;
}

/**
 * Exact Steam profile XP required to reach `level` from level 0.
 * Levels 1..10 cost 100 XP each, 11..20 cost 200 XP each, etc.
 */
export function xpForLevel(level: number): number {
  const lvl = Math.max(0, Math.floor(Number(level) || 0));
  if (lvl === 0) return 0;
  const fullTens = Math.floor(lvl / 10);
  const rem = lvl % 10;
  // Sum of 10 * (100 * k) for k=1..fullTens = 500 * fullTens * (fullTens + 1)
  const fullXp = 500 * fullTens * (fullTens + 1);
  const remXp = rem * (fullTens + 1) * 100;
  return fullXp + remXp;
}

/**
 * Exact Steam level for a given cumulative XP value.
 */
export function levelFromXp(xp: number): number {
  const safeXp = Math.max(0, Math.floor(Number(xp) || 0));
  if (safeXp === 0) return 0;
  // Solve 500 * k * (k + 1) <= safeXp for full tens k
  let fullTens = Math.floor((-1 + Math.sqrt(1 + (4 * safeXp) / 500)) / 2);
  while (500 * (fullTens + 1) * (fullTens + 2) <= safeXp) fullTens += 1;
  while (fullTens > 0 && 500 * fullTens * (fullTens + 1) > safeXp) fullTens -= 1;
  const leftover = safeXp - 500 * fullTens * (fullTens + 1);
  const perLevel = (fullTens + 1) * 100;
  return fullTens * 10 + Math.floor(leftover / perLevel);
}

export function getEligibleBadgeSets(
  allRows: CardSetRow[],
  opts: {
    mode: BadgeCraftMode;
    minQty: number;
    ownedBadges?: Map<string, number>;
  },
): Array<{ row: CardSetRow; alreadyCrafted: number; maxCrafts: number; remaining: number }> {
  const { mode, minQty, ownedBadges } = opts;
  const out: Array<{ row: CardSetRow; alreadyCrafted: number; maxCrafts: number; remaining: number }> = [];

  for (let i = 0; i < allRows.length; i += 1) {
    const row = allRows[i];
    if (mode === 'normal' && row.foil) continue;
    if (mode === 'foil' && !row.foil) continue;
    if (!Number.isFinite(row.price_set) || row.price_set <= 0) continue;
    if (minQty > 0 && row.qty_avg < minQty) continue;

    const maxCrafts = row.foil ? 1 : 5;
    const badgeKey = `${row.appid}:${row.foil ? 'f' : 'n'}`;
    const alreadyCrafted = Math.min(maxCrafts, Math.max(0, ownedBadges?.get(badgeKey) ?? row.badge_lvl ?? 0));
    const remaining = maxCrafts - alreadyCrafted;
    if (remaining <= 0) continue;

    out.push({ row, alreadyCrafted, maxCrafts, remaining });
  }

  out.sort((a, b) => {
    if (a.row.price_set !== b.row.price_set) return a.row.price_set - b.row.price_set;
    if (b.row.qty_avg !== a.row.qty_avg) return b.row.qty_avg - a.row.qty_avg;
    return a.row.appidNum - b.row.appidNum;
  });

  return out;
}

export function computeLevelCraftPlan(
  allRows: CardSetRow[],
  opts: {
    currentLevel: number;
    targetLevel: number;
    mode: BadgeCraftMode;
    minQty: number;
    ownedBadges?: Map<string, number>;
    maxRows?: number;
  },
): LevelCraftPlan {
  const curLvl = Math.max(0, Math.min(5000, Math.floor(Number(opts.currentLevel) || 0)));
  const tgtLvl = Math.max(curLvl, Math.min(5000, Math.floor(Number(opts.targetLevel) || curLvl)));
  const currentXp = xpForLevel(curLvl);
  const targetXp = xpForLevel(tgtLvl);
  const xpNeeded = Math.max(0, targetXp - currentXp);
  const setsNeeded = Math.ceil(xpNeeded / 100);

  if (setsNeeded === 0) {
    return {
      currentLevel: curLvl,
      targetLevel: tgtLvl,
      currentXp,
      targetXp,
      xpNeeded: 0,
      setsNeeded: 0,
      setsFulfilled: 0,
      shortfallSets: 0,
      totalCost: 0,
      avgCostPerSet: 0,
      gamesCount: 0,
      totalCards: 0,
      rows: [],
    };
  }

  const eligible = getEligibleBadgeSets(allRows, {
    mode: opts.mode,
    minQty: opts.minQty,
    ownedBadges: opts.ownedBadges,
  });

  const rows: CraftPlanRow[] = [];
  let setsRemaining = setsNeeded;
  let cumSets = 0;
  let cumCost = 0;
  let totalCards = 0;
  const maxRows = opts.maxRows ?? 500;

  for (let i = 0; i < eligible.length && setsRemaining > 0; i += 1) {
    const { row, alreadyCrafted, maxCrafts, remaining } = eligible[i];
    const craftsToBuy = Math.min(remaining, setsRemaining);
    const subtotal = craftsToBuy * row.price_set;
    cumSets += craftsToBuy;
    cumCost += subtotal;
    totalCards += craftsToBuy * row.count;
    setsRemaining -= craftsToBuy;

    if (rows.length < maxRows) {
      const cumXp = currentXp + cumSets * 100;
      rows.push({
        rank: rows.length + 1,
        appid: row.appid,
        game: row.baseGame || row.game,
        foil: row.foil,
        cardCount: row.count,
        qtyAvg: row.qty_avg,
        priceSet: row.price_set,
        alreadyCrafted,
        maxCrafts,
        craftsToBuy,
        subtotal,
        cumSets,
        cumXp,
        cumLevel: levelFromXp(cumXp),
        cumCost,
      });
    }
  }

  return {
    currentLevel: curLvl,
    targetLevel: tgtLvl,
    currentXp,
    targetXp,
    xpNeeded,
    setsNeeded,
    setsFulfilled: cumSets,
    shortfallSets: Math.max(0, setsNeeded - cumSets),
    totalCost: cumCost,
    avgCostPerSet: cumSets > 0 ? cumCost / cumSets : 0,
    gamesCount: rows.length,
    totalCards,
    rows,
  };
}

export const LEVEL_MILESTONES = [10, 20, 30, 50, 75, 100, 150, 200, 300, 500] as const;

export function computeLevelMilestones(
  allRows: CardSetRow[],
  opts: {
    mode: BadgeCraftMode;
    minQty: number;
    ownedBadges?: Map<string, number>;
    milestones?: readonly number[];
  },
): LevelMilestoneRow[] {
  const targets = opts.milestones || LEVEL_MILESTONES;
  const eligible = getEligibleBadgeSets(allRows, {
    mode: opts.mode,
    minQty: opts.minQty,
    ownedBadges: opts.ownedBadges,
  });

  // Single linear pass over sorted sets for all milestones
  const sortedTargets = [...targets].sort((a, b) => a - b);
  const results: LevelMilestoneRow[] = [];

  let setIdx = 0;
  let setUsed = 0;
  let cumSets = 0;
  let cumCost = 0;

  for (const lvl of sortedTargets) {
    const totalXp = xpForLevel(lvl);
    const totalSets = Math.ceil(totalXp / 100);
    while (cumSets < totalSets && setIdx < eligible.length) {
      const item = eligible[setIdx];
      const avail = item.remaining - setUsed;
      const take = Math.min(avail, totalSets - cumSets);
      cumSets += take;
      cumCost += take * item.row.price_set;
      setUsed += take;
      if (setUsed >= item.remaining) {
        setIdx += 1;
        setUsed = 0;
      }
    }
    const achievable = cumSets >= totalSets;
    results.push({
      level: lvl,
      totalXp,
      totalSets,
      totalCost: achievable ? cumCost : Number.NaN,
      avgCostPerSet: achievable && totalSets > 0 ? cumCost / totalSets : Number.NaN,
      achievable,
    });
  }

  return results;
}
