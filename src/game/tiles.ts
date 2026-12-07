/** Tiles and 财神 for 绍兴硬爆头 (144-tile wall). */

export type Suit = "wan" | "tong" | "tiao";
export type Wind = "east" | "south" | "west" | "north";

export interface Tile {
  id: number;
  key: string;
  label: string;
  category: "suit" | "wind" | "flower";
  suit?: Suit;
  rank?: number;
  wind?: Wind;
}

const SUITS: Suit[] = ["wan", "tong", "tiao"];
const WINDS: Wind[] = ["east", "south", "west", "north"];
const SUIT_LABEL: Record<Suit, string> = { wan: "万", tong: "筒", tiao: "条" };
const RANK_LABEL = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
const WIND_LABEL: Record<Wind, string> = {
  east: "东",
  south: "南",
  west: "西",
  north: "北",
};
const FLOWER_LABEL: Record<string, string> = {
  zhong: "中",
  fa: "发",
  bai: "白",
  chun: "春",
  xia: "夏",
  qiu: "秋",
  dong: "冬",
  mei: "梅",
  lan: "兰",
  zhu: "竹",
  ju: "菊",
};

let seq = 1;

export function tileLabel(key: string): string {
  if (key.startsWith("flower-")) return FLOWER_LABEL[key.slice("flower-".length)] ?? key;
  if (key.startsWith("wind-")) return WIND_LABEL[key.slice("wind-".length) as Wind] ?? key;
  const [suit, rankStr] = key.split("-");
  const rank = Number(rankStr);
  return `${RANK_LABEL[rank] ?? rankStr}${SUIT_LABEL[suit as Suit] ?? ""}`;
}

export function isFlowerKey(key: string): boolean {
  return key.startsWith("flower-");
}

export function makeTile(key: string, id?: number): Tile {
  const tileId = id ?? seq++;
  if (key.startsWith("flower-")) {
    return { id: tileId, key, label: tileLabel(key), category: "flower" };
  }
  if (key.startsWith("wind-")) {
    const wind = key.slice("wind-".length) as Wind;
    return { id: tileId, key, label: tileLabel(key), category: "wind", wind };
  }
  const [suit, rankStr] = key.split("-");
  const rank = Number(rankStr);
  return {
    id: tileId,
    key,
    label: tileLabel(key),
    category: "suit",
    suit: suit as Suit,
    rank,
  };
}

/** 144 tiles: 万筒条 1–9 ×4, 东南西北 ×4, 中发白 ×4, 季节花 ×1. */
export function createDeck(): Tile[] {
  const tiles: Tile[] = [];
  for (const suit of SUITS) {
    for (let rank = 1; rank <= 9; rank++) {
      for (let copy = 0; copy < 4; copy++) tiles.push(makeTile(`${suit}-${rank}`));
    }
  }
  for (const wind of WINDS) {
    for (let copy = 0; copy < 4; copy++) tiles.push(makeTile(`wind-${wind}`));
  }
  for (const dragon of ["zhong", "fa", "bai"]) {
    for (let copy = 0; copy < 4; copy++) tiles.push(makeTile(`flower-${dragon}`));
  }
  for (const season of ["chun", "xia", "qiu", "dong", "mei", "lan", "zhu", "ju"]) {
    tiles.push(makeTile(`flower-${season}`));
  }
  return tiles;
}

/**
 * 财神 = 指示牌的下一张.
 * 序数 9→1，风牌 东→南→西→北→东.
 * 指示牌是花（中发白或春夏秋冬梅兰竹菊）时，财神为东风.
 */
export function caiShenFromIndicator(indicatorKey: string): string {
  if (isFlowerKey(indicatorKey)) return "wind-east";
  if (indicatorKey.startsWith("wind-")) {
    const wind = indicatorKey.slice("wind-".length);
    const i = WINDS.indexOf(wind as Wind);
    if (i < 0) throw new Error(`无法识别的牌: ${indicatorKey}`);
    return `wind-${WINDS[(i + 1) % WINDS.length]}`;
  }
  const [suit, rankStr] = indicatorKey.split("-");
  const rank = Number(rankStr);
  if (!SUITS.includes(suit as Suit) || rank < 1 || rank > 9) {
    throw new Error(`无法识别的牌: ${indicatorKey}`);
  }
  const next = rank === 9 ? 1 : rank + 1;
  return `${suit}-${next}`;
}

export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

/** Build a wall whose deal order yields `hands` (dealer 14, others 13), then `rest` from head to tail. */
export function buildDealWall(dealer: number, hands: Tile[][], rest: Tile[] = []): Tile[] {
  if (hands.length !== 4) throw new Error("需要四家手牌");
  const queues = hands.map((h) => h.slice());
  for (let seat = 0; seat < 4; seat++) {
    const need = seat === dealer ? 14 : 13;
    if (queues[seat]!.length !== need) {
      throw new Error(`座位 ${seat} 应有 ${need} 张，实际 ${queues[seat]!.length}`);
    }
  }
  const dealerExtra = queues[dealer]!.pop()!;
  const wall: Tile[] = [];
  for (let round = 0; round < 13; round++) {
    for (let step = 0; step < 4; step++) {
      const seat = (dealer + step) % 4;
      wall.push(queues[seat]!.shift()!);
    }
  }
  wall.push(dealerExtra);
  wall.push(...rest);
  return wall;
}
