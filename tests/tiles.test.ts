import { describe, expect, it } from "vitest";
import { caiShenFromIndicator, createDeck, isFlowerKey } from "../src/game/tiles.ts";

describe("财神", () => {
  it("序数牌加一，9 回到 1", () => {
    expect(caiShenFromIndicator("wan-5")).toBe("wan-6");
    expect(caiShenFromIndicator("wan-9")).toBe("wan-1");
    expect(caiShenFromIndicator("tong-9")).toBe("tong-1");
    expect(caiShenFromIndicator("tiao-1")).toBe("tiao-2");
    expect(caiShenFromIndicator("tiao-8")).toBe("tiao-9");
  });

  it("风牌按东南西北循环", () => {
    expect(caiShenFromIndicator("wind-east")).toBe("wind-south");
    expect(caiShenFromIndicator("wind-south")).toBe("wind-west");
    expect(caiShenFromIndicator("wind-west")).toBe("wind-north");
    expect(caiShenFromIndicator("wind-north")).toBe("wind-east");
  });

  it("花牌（中发白与季节花）都定东风", () => {
    for (const key of [
      "flower-zhong",
      "flower-fa",
      "flower-bai",
      "flower-chun",
      "flower-xia",
      "flower-qiu",
      "flower-dong",
      "flower-mei",
      "flower-lan",
      "flower-zhu",
      "flower-ju",
    ]) {
      expect(isFlowerKey(key)).toBe(true);
      expect(caiShenFromIndicator(key)).toBe("wind-east");
    }
  });
});

describe("牌墙", () => {
  it("共 144 张，花牌 20、序数 108、风 16", () => {
    const deck = createDeck();
    expect(deck).toHaveLength(144);
    expect(new Set(deck.map((tile) => tile.id)).size).toBe(144);
    expect(deck.filter((tile) => tile.category === "flower")).toHaveLength(20);
    expect(deck.filter((tile) => tile.category === "suit")).toHaveLength(108);
    expect(deck.filter((tile) => tile.category === "wind")).toHaveLength(16);
    expect(deck.filter((tile) => tile.key === "flower-mei")).toHaveLength(1);
    expect(deck.filter((tile) => tile.key === "flower-zhong")).toHaveLength(4);
    expect(deck.filter((tile) => tile.key === "wan-9")).toHaveLength(4);
  });
});
