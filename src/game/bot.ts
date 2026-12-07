/** Lightweight seat logic for robots and for human timeouts. */

import type { Engine } from "./engine.ts";
import type { Tile } from "./tiles.ts";

export type GameAction =
  | { kind: "hu" }
  | { kind: "piao" }
  | { kind: "pass" }
  | { kind: "peng" }
  | { kind: "minggang" }
  | { kind: "chi"; ids: [number, number] }
  | { kind: "angang"; key: string }
  | { kind: "jiagang"; key: string }
  | { kind: "discard"; tileId: number };

export function perform(engine: Engine, seat: number, action: GameAction): void {
  switch (action.kind) {
    case "hu":
      engine.hu(seat);
      return;
    case "piao":
      engine.piao(seat);
      return;
    case "pass":
      engine.pass(seat);
      return;
    case "peng":
      engine.peng(seat);
      return;
    case "minggang":
      engine.mingGang(seat);
      return;
    case "chi":
      engine.chi(seat, action.ids);
      return;
    case "angang":
      engine.anGang(seat, action.key);
      return;
    case "jiagang":
      engine.jiaGang(seat, action.key);
      return;
    case "discard":
      engine.discard(seat, action.tileId);
      return;
    default:
      throw new Error("未知操作");
  }
}

function discardScore(tile: Tile, hand: readonly Tile[], wildKey: string): number {
  if (tile.key === wildKey) return -1000;
  const count = hand.filter((item) => item.key === tile.key).length;
  if (tile.category === "wind") {
    if (count >= 3) return -60;
    if (count === 2) return 20;
    return 120;
  }
  if (tile.category !== "suit" || tile.rank == null) return 50;
  if (count >= 3) return -50;
  const has = (rank: number) =>
    rank >= 1 &&
    rank <= 9 &&
    hand.some((item) => item.suit === tile.suit && item.rank === rank && item.key !== wildKey);
  const touch = has(tile.rank - 1) || has(tile.rank + 1);
  const near = has(tile.rank - 2) || has(tile.rank + 2);
  if (count === 2 && touch) return -30;
  if (count === 2) return 0;
  if (!touch && !near) return 90;
  if (touch) return -10;
  return 25;
}

function chooseDiscard(hand: readonly Tile[], wildKey: string): Tile {
  let best = hand[0]!;
  let bestScore = -Infinity;
  for (const tile of hand) {
    const score = discardScore(tile, hand, wildKey);
    if (score > bestScore || (score === bestScore && tile.id > best.id)) {
      best = tile;
      bestScore = score;
    }
  }
  return best;
}

/**
 * `bot` eats and gangs. `timeout` only hus when it can, otherwise discards or passes,
 * so a disconnected friend is not dragged into melds.
 */
export function decide(engine: Engine, seat: number, style: "bot" | "timeout"): GameAction | null {
  const legal = engine.legal(seat);
  if (engine.phase === "turn" && engine.current === seat) {
    if (legal.hu) return { kind: "hu" };
    if (style === "bot" && legal.anGangs.length > 0) {
      return { kind: "angang", key: legal.anGangs[0]! };
    }
    if (style === "bot" && legal.jiaGangs.length > 0) {
      return { kind: "jiagang", key: legal.jiaGangs[0]! };
    }
    const hand = engine.handOf(seat).filter((tile) => tile.category !== "flower");
    if (hand.length === 0) return null;
    const tile = chooseDiscard(hand, engine.wildKey);
    return { kind: "discard", tileId: tile.id };
  }
  if (engine.phase === "claim" && engine.waitingSeats().includes(seat)) {
    if (legal.hu) return { kind: "hu" };
    if (style === "timeout") return { kind: "pass" };
    if (legal.mingGang) return { kind: "minggang" };
    if (legal.peng) return { kind: "peng" };
    const safeChi = legal.chi.find((opt) => {
      const hand = engine.handOf(seat);
      return opt.ids.every((id) => {
        const tile = hand.find((item) => item.id === id);
        if (!tile) return false;
        return hand.filter((item) => item.key === tile.key).length === 1;
      });
    });
    if (safeChi) return { kind: "chi", ids: safeChi.ids };
    return { kind: "pass" };
  }
  return null;
}
