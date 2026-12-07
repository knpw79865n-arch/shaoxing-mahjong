import { describe, expect, it } from "vitest";
import { canFormSets, evaluateDadiaoRon, evaluateSelfDraw, isBaotouReady, isCaiPairWin, isStandardWin } from "../src/game/win.ts";
import { baotouReady, pingHuHand, repeat, T, tiles } from "./helpers.ts";

const WILD = "wind-east";

describe("面子", () => {
  it("能拆顺子和刻子，不能把七对当胡牌", () => {
    expect(canFormSets(tiles(["wan-1", "wan-2", "wan-3", "wan-4", "wan-5", "wan-6"]), 2)).toBe(true);
    expect(canFormSets(tiles(["wan-1", "wan-1", "wan-1", "tong-2", "tong-2", "tong-2"]), 2)).toBe(true);
    expect(canFormSets(tiles(["wan-1", "wan-1", "wan-1", "wan-2", "wan-3", "wan-4"]), 2)).toBe(true);
    const pairs = [
      "wan-1", "wan-1", "wan-2", "wan-2", "wan-3", "wan-3", "wan-4", "wan-4",
      "tong-5", "tong-5", "tong-6", "tong-6", "tiao-7", "tiao-7",
    ];
    expect(isStandardWin(tiles(pairs), 0)).toBe(false);
  });
});

describe("平胡与爆头", () => {
  it("无财神可以自摸平胡", () => {
    const hand = pingHuHand();
    const drawn = hand.find((tile) => tile.key === "tong-9")!;
    const ev = evaluateSelfDraw(hand, 0, WILD, drawn.id);
    expect(ev).toMatchObject({ win: true, baotou: false, dadiao: false });
  });

  it("财神不能拿来填顺子", () => {
    const hand = tiles([
      "wan-1", "wan-2", "wan-3",
      "wan-4", "wan-5", "wan-6",
      "wan-7", "wan-8", "wan-9",
      "tong-1", "tong-3",
      "tong-9", "tong-9",
      WILD,
    ]);
    const drawn = hand.find((tile) => tile.key === WILD)!;
    expect(evaluateSelfDraw(hand, 0, WILD, drawn.id).win).toBe(false);
  });

  it("普通对倒听牌时摸到财神不算胡", () => {
    const hand = tiles([
      "wan-1", "wan-2", "wan-3",
      "wan-4", "wan-5", "wan-6",
      "wan-7", "wan-8", "wan-9",
      "tong-1", "tong-2", "tong-3",
      "tong-9",
      WILD,
    ]);
    const drawn = hand.find((tile) => tile.key === WILD)!;
    expect(evaluateSelfDraw(hand, 0, WILD, drawn.id).win).toBe(false);
  });

  it("一张财神做将头时，摸任何牌都是爆头", () => {
    const ready = baotouReady();
    expect(isBaotouReady(ready, 0, WILD)).toBe(true);
    for (const key of ["wan-9", "tong-8", "tiao-1", "wind-south", WILD]) {
      const drawn = T(key);
      const ev = evaluateSelfDraw([...ready, drawn], 0, WILD, drawn.id);
      expect(ev).toMatchObject({ win: true, baotou: true, dadiao: false });
    }
  });

  it("两张财神做将、四个面子已齐，也是爆头，可以改飘", () => {
    const body = tiles([
      "wan-1", "wan-2", "wan-3",
      "wan-4", "wan-5", "wan-6",
      "wan-7", "wan-8", "wan-9",
      "tong-1", "tong-2",
    ]);
    const wilds = repeat(WILD, 2);
    const drawn = T("tong-3");
    const hand = [...body, ...wilds, drawn];
    expect(isCaiPairWin(hand, 0, WILD)).toBe(true);
    expect(isBaotouReady(hand.filter((tile) => tile.id !== drawn.id), 0, WILD)).toBe(false);
    expect(evaluateSelfDraw(hand, 0, WILD, drawn.id)).toMatchObject({ win: true, baotou: true });
  });

  it("四张财神：三张作刻、一张作将头，摸任何牌都胡", () => {
    const naturals = tiles([
      "wan-1", "wan-2", "wan-3",
      "wan-4", "wan-5", "wan-6",
      "tong-7", "tong-8", "tong-9",
    ]);
    const ready = [...naturals, ...repeat(WILD, 4)];
    expect(isBaotouReady(ready, 0, WILD)).toBe(true);
    const drawn = T("tiao-5");
    const ev = evaluateSelfDraw([...ready, drawn], 0, WILD, drawn.id);
    expect(ev).toMatchObject({ win: true, baotou: true });
    expect([...ready, drawn].filter((tile) => tile.key === WILD)).toHaveLength(4);
  });
});

describe("大吊", () => {
  it("单张非财神可以吃胡相同的牌，财神大吊不能荣和", () => {
    const standing = T("wan-5");
    expect(evaluateDadiaoRon([standing], 4, WILD, T("wan-5"))).toMatchObject({
      win: true,
      baotou: false,
      dadiao: true,
    });
    expect(evaluateDadiaoRon([standing], 4, WILD, T("wan-6")).win).toBe(false);
    expect(evaluateDadiaoRon([T(WILD)], 4, WILD, T("wan-5")).win).toBe(false);
    expect(evaluateDadiaoRon([standing], 4, WILD, T(WILD)).win).toBe(false);
  });

  it("单吊非财神时自摸财神，算爆头大吊", () => {
    const standing = T("wan-5");
    const drawn = T(WILD);
    expect(evaluateSelfDraw([standing, drawn], 4, WILD, drawn.id)).toMatchObject({
      win: true,
      baotou: true,
      dadiao: true,
    });
  });

  it("财神单吊必须自摸，摸任何牌都胡", () => {
    const standing = T(WILD);
    expect(isBaotouReady([standing], 4, WILD)).toBe(true);
    const drawn = T("tiao-2");
    expect(evaluateSelfDraw([standing, drawn], 4, WILD, drawn.id)).toMatchObject({
      win: true,
      baotou: true,
      dadiao: true,
    });
  });
});
