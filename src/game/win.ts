/**
 * 硬爆头 win detection.
 *
 * 财神只能做将（或三张财神自己组成刻子），不能填进顺子/别人的刻子。
 * 没有财神：普通 4 面子 + 1 将，才可以平胡。
 * 有财神，只有爆头：
 *   1. 听任意：摸牌前是「1 张财神做将头 + 其余成面子」（多出来的财神按 3 张一组）。
 *      摸到任何牌都胡。
 *   2. 双财做将：胡牌时正好 2 张财神做将，其余牌正好是 4 个面子。
 */

import type { Tile } from "./tiles.ts";

export interface WinEval {
  win: boolean;
  baotou: boolean;
  dadiao: boolean;
}

const NONE: WinEval = { win: false, baotou: false, dadiao: false };

export function countKeys(tiles: readonly Tile[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const tile of tiles) counts.set(tile.key, (counts.get(tile.key) ?? 0) + 1);
  return counts;
}

function suitOf(key: string): { suit: string; rank: number } | null {
  if (key.startsWith("wind-") || key.startsWith("flower-")) return null;
  const [suit, rankStr] = key.split("-");
  const rank = Number(rankStr);
  if (!suit || !Number.isInteger(rank)) return null;
  return { suit, rank };
}

/** Use every tile as pungs and chows. `setsNeeded` × 3 tiles. */
export function canFormSets(tiles: readonly Tile[], setsNeeded: number): boolean {
  if (tiles.length !== setsNeeded * 3) return false;
  if (setsNeeded === 0) return true;
  return backtrack(countKeys(tiles));
}

function backtrack(counts: Map<string, number>): boolean {
  const keys = [...counts.keys()].sort();
  let key: string | null = null;
  for (const candidate of keys) {
    if ((counts.get(candidate) ?? 0) > 0) {
      key = candidate;
      break;
    }
  }
  if (!key) return true;
  const have = counts.get(key) ?? 0;

  if (have >= 3) {
    counts.set(key, have - 3);
    if (backtrack(counts)) return true;
    counts.set(key, have);
  }

  const suit = suitOf(key);
  if (suit && suit.rank <= 7) {
    const k2 = `${suit.suit}-${suit.rank + 1}`;
    const k3 = `${suit.suit}-${suit.rank + 2}`;
    const c2 = counts.get(k2) ?? 0;
    const c3 = counts.get(k3) ?? 0;
    if (c2 > 0 && c3 > 0) {
      counts.set(key, have - 1);
      counts.set(k2, c2 - 1);
      counts.set(k3, c3 - 1);
      if (backtrack(counts)) return true;
      counts.set(key, have);
      counts.set(k2, c2);
      counts.set(k3, c3);
    }
  }
  return false;
}

export function isStandardWin(concealed: readonly Tile[], meldCount: number): boolean {
  if (concealed.length !== 14 - 3 * meldCount) return false;
  const counts = countKeys(concealed);
  for (const [key, n] of counts) {
    if (n < 2) continue;
    let skipped = 0;
    const rest: Tile[] = [];
    for (const tile of concealed) {
      if (tile.key === key && skipped < 2) {
        skipped++;
        continue;
      }
      rest.push(tile);
    }
    if (canFormSets(rest, 4 - meldCount)) return true;
  }
  return false;
}

/**
 * 13-tile listen: one wild is the head, every other tile is already a finished set.
 * Extra wilds must form pungs of the wild tile itself (groups of 3).
 */
export function isBaotouReady(
  concealed: readonly Tile[],
  meldCount: number,
  wildKey: string,
): boolean {
  if (concealed.length !== 13 - 3 * meldCount) return false;
  const wilds = concealed.filter((tile) => tile.key === wildKey);
  const naturals = concealed.filter((tile) => tile.key !== wildKey);
  if (wilds.length < 1) return false;
  const extra = wilds.length - 1;
  if (extra % 3 !== 0) return false;
  const setsNeeded = 4 - meldCount - extra / 3;
  if (setsNeeded < 0) return false;
  return canFormSets(naturals, setsNeeded);
}

/** Exactly two wilds as the pair, everything else finished sets. */
export function isCaiPairWin(
  concealed: readonly Tile[],
  meldCount: number,
  wildKey: string,
): boolean {
  if (concealed.length !== 14 - 3 * meldCount) return false;
  const wilds = concealed.filter((tile) => tile.key === wildKey);
  const naturals = concealed.filter((tile) => tile.key !== wildKey);
  if (wilds.length < 2) return false;
  const extra = wilds.length - 2;
  if (extra % 3 !== 0) return false;
  const setsNeeded = 4 - meldCount - extra / 3;
  if (setsNeeded < 0) return false;
  return canFormSets(naturals, setsNeeded);
}

function dadiao(meldCount: number, concealedLength: number): boolean {
  return meldCount === 4 && concealedLength === 2;
}

function baotouByRemoving(
  concealed: readonly Tile[],
  meldCount: number,
  wildKey: string,
  winTile: Tile,
): boolean {
  const waiting = concealed.filter((tile) => tile.id !== winTile.id);
  return isBaotouReady(waiting, meldCount, wildKey);
}

/**
 * Self-draw check.
 * `drawnId === null` is the dealer's opening hand (any tile may be treated as the one just drawn).
 */
export function evaluateSelfDraw(
  concealed: readonly Tile[],
  meldCount: number,
  wildKey: string,
  drawnId: number | null,
): WinEval {
  if (concealed.length !== 14 - 3 * meldCount) return NONE;
  const hasWild = concealed.some((tile) => tile.key === wildKey);
  const asBaotou = (): WinEval => ({
    win: true,
    baotou: true,
    dadiao: dadiao(meldCount, concealed.length),
  });

  const drawn = drawnId == null ? null : concealed.find((tile) => tile.id === drawnId) ?? null;
  if (drawnId != null && !drawn) return NONE;

  if (drawn) {
    if (baotouByRemoving(concealed, meldCount, wildKey, drawn)) return asBaotou();
  } else {
    for (const tile of concealed) {
      if (baotouByRemoving(concealed, meldCount, wildKey, tile)) return asBaotou();
    }
  }

  if (isCaiPairWin(concealed, meldCount, wildKey)) return asBaotou();

  // 财神大吊: the only standing tile is natural, and the self-drawn tile is the wild.
  if (
    drawn &&
    meldCount === 4 &&
    concealed.length === 2 &&
    drawn.key === wildKey
  ) {
    const other = concealed.find((tile) => tile.id !== drawn.id);
    if (other && other.key !== wildKey) return asBaotou();
  }

  if (!hasWild && isStandardWin(concealed, meldCount)) {
    return { win: true, baotou: false, dadiao: dadiao(meldCount, concealed.length) };
  }
  return NONE;
}

/** 大吊 on a discard: one natural tile standing, discard matches it. Wild 大吊 cannot ron. */
export function evaluateDadiaoRon(
  concealed: readonly Tile[],
  meldCount: number,
  wildKey: string,
  discard: Tile,
): WinEval {
  if (meldCount !== 4 || concealed.length !== 1) return NONE;
  const only = concealed[0];
  if (!only) return NONE;
  if (only.key === wildKey || discard.key === wildKey) return NONE;
  if (discard.category === "flower") return NONE;
  if (discard.key !== only.key) return NONE;
  return { win: true, baotou: false, dadiao: true };
}
