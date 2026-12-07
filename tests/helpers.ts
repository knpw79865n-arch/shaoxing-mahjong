import { makeTile, type Tile } from "../src/game/tiles.ts";

export function T(key: string): Tile {
  return makeTile(key);
}

export function tiles(keys: readonly string[]): Tile[] {
  return keys.map((key) => makeTile(key));
}

export function repeat(key: string, count: number): Tile[] {
  return Array.from({ length: count }, () => makeTile(key));
}

/** 14-tile 平胡: 123456789万 123筒 99筒. */
export function pingHuHand(): Tile[] {
  return tiles([
    "wan-1", "wan-2", "wan-3",
    "wan-4", "wan-5", "wan-6",
    "wan-7", "wan-8", "wan-9",
    "tong-1", "tong-2", "tong-3",
    "tong-9", "tong-9",
  ]);
}

/** 13-tile 爆头听牌: 4 个自然面子 + 1 张财神. */
export function baotouReady(wildKey = "wind-east"): Tile[] {
  return tiles([
    "wan-1", "wan-2", "wan-3",
    "wan-4", "wan-5", "wan-6",
    "wan-7", "wan-8", "wan-9",
    "tong-1", "tong-2", "tong-3",
    wildKey,
  ]);
}
