import { describe, expect, it } from "vitest";
import { decide, perform } from "../src/game/bot.ts";
import { Engine, type Meld } from "../src/game/engine.ts";
import { buildDealWall, mulberry32, type Tile } from "../src/game/tiles.ts";
import { pingHuHand, repeat, T, tiles } from "./helpers.ts";

const settings = { baseScore: 1, cap: null as number | null, chengbao: true };

function engine(): Engine {
  return new Engine({
    names: ["甲", "乙", "丙", "丁"],
    settings,
    rng: mulberry32(1),
    autostart: false,
  });
}

function filler(keys: string[]): Tile[] {
  return tiles(keys);
}

function pengs(keys: string[]): Meld[] {
  return keys.map((key) => ({
    type: "peng" as const,
    key,
    tiles: repeat(key, 3),
    fromSeat: 2,
  }));
}

describe("发牌与补花", () => {
  it("庄家起手的花从牌墙尾部补，闲家等轮到自己再补", () => {
    const flower = T("flower-zhong");
    const dealerReplacement = T("wan-8");
    const seat1Replacement = T("tong-5");
    const head = T("tiao-6");
    const dealer = [...tiles(["wan-1", "wan-2", "wan-3", "wan-4", "wan-5", "wan-6", "wan-7", "tiao-1", "tiao-2", "tiao-3", "tiao-4", "tiao-5", "wind-north"]), flower];
    const hands = [0, 1, 2, 3].map((seat) => {
      if (seat === 0) return dealer;
      const base = ["tong-1", "tong-2", "tong-3", "tong-4", "tong-6", "tong-7", "tong-8", "tiao-7", "tiao-8", "tiao-9", "wan-9", "wind-south", "wind-west"];
      if (seat === 1) base[0] = "flower-mei";
      return tiles(base);
    });
    const seat1Flower = hands[1]!.find((tile) => tile.key === "flower-mei")!;
    const wall = buildDealWall(0, hands, [head, seat1Replacement, dealerReplacement]);
    const game = engine();
    game.beginWithWall({ dealer: 0, indicator: T("flower-bai"), wall });
    expect(game.wildKey).toBe("wind-east");
    expect(game.view(0).seats[0]!.flowers.map((tile) => tile.id)).toContain(flower.id);
    expect(game.handOf(0).map((tile) => tile.id)).toContain(dealerReplacement.id);
    expect(game.handOf(0).some((tile) => tile.category === "flower")).toBe(false);
    expect(game.handOf(1).some((tile) => tile.id === seat1Flower.id)).toBe(true);

    const discard = game.handOf(0).find((tile) => tile.key === "wind-south" || tile.category === "wind") ?? game.handOf(0)[0]!;
    game.discard(0, discard.id);
    expect(game.current).toBe(1);
    expect(game.handOf(1).some((tile) => tile.category === "flower")).toBe(false);
    expect(game.view(1).seats[1]!.flowers.map((tile) => tile.id)).toContain(seat1Flower.id);
    expect(game.handOf(1).map((tile) => tile.id)).toContain(head.id);
  });
});

describe("行牌", () => {
  it("财神打出后不能被碰", () => {
    const game = engine();
    const wilds = repeat("wind-east", 3);
    const hands = [
      [...wilds.slice(0, 1), ...filler(["wan-1", "wan-2", "wan-3", "wan-4", "wan-5", "wan-6", "wan-7", "wan-8", "wan-9", "tong-1", "tong-2", "tong-3", "tong-4"])],
      [...wilds.slice(1), ...filler(["tiao-1", "tiao-2", "tiao-3", "tiao-4", "tiao-5", "tiao-6", "tiao-7", "tiao-8", "tiao-9", "tong-5", "tong-6"])],
      filler(["wan-9", "wan-8", "wan-7", "tiao-9", "tiao-8", "tiao-7", "tong-9", "tong-8", "tong-7", "wind-south", "wind-west", "wind-north", "tong-2"]),
      filler(["wan-3", "wan-4", "wan-5", "tiao-3", "tiao-4", "tiao-5", "tong-3", "tong-4", "tong-5", "wind-south", "wind-north", "wan-6", "tiao-6"]),
    ];
    game.loadPosition({
      wildKey: "wind-east",
      hands,
      current: 0,
      wall: repeat("wan-2", 6),
      justDrawnId: wilds[0]!.id,
    });
    game.discard(0, wilds[0]!.id);
    expect(game.phase).toBe("turn");
    expect(game.current).toBe(1);
    expect(game.meldCountOf(1)).toBe(0);
  });

  it("吃碰记在供牌人身上，下家优先于对家碰，胡优先于碰", () => {
    const game = engine();
    const discard = T("wan-3");
    const chiA = T("wan-1");
    const chiB = T("wan-2");
    game.loadPosition({
      wildKey: "wind-east",
      current: 0,
      wall: repeat("tong-1", 8),
      hands: [
        [discard, ...filler(["tiao-1", "tiao-2", "tiao-3", "tiao-4", "tiao-5", "tiao-6", "tiao-7", "tiao-8", "tiao-9", "tong-2", "tong-3", "tong-4", "tong-5"])],
        [chiA, chiB, ...filler(["wan-9", "tiao-9", "tong-9", "wind-south", "wind-west", "wind-north", "wan-8", "wan-7", "wan-6", "tiao-2", "tong-6"])],
        filler(["wan-4", "wan-5", "wan-6", "tiao-4", "tiao-5", "tiao-6", "tong-7", "tong-8", "wind-south", "wind-north", "wan-9", "tiao-8", "tiao-7"]),
        filler(["tong-2", "tong-3", "tong-4", "tiao-1", "tiao-3", "wan-5", "wan-6", "wan-7", "wind-west", "wind-north", "tong-8", "tiao-9", "wan-8"]),
      ],
    });
    game.discard(0, discard.id);
    expect(game.phase).toBe("claim");
    expect(game.legal(1).chi.map((opt) => opt.label)).toContain("一二三万");
    expect(game.legal(2).chi).toHaveLength(0);
    game.chi(1, [chiB.id, chiA.id]);
    expect(game.current).toBe(1);
    expect(game.view(1).relations).toEqual([{ claimer: 1, source: 0, count: 1 }]);

    const left = T("tong-9");
    const far = [T("tong-9"), T("tong-9")];
    const near = [T("tong-9"), T("tong-9")];
    const game2 = engine();
    game2.loadPosition({
      wildKey: "wind-east",
      current: 0,
      wall: repeat("wan-1", 4),
      hands: [
        [left, ...filler(["wan-1", "wan-2", "wan-3", "tiao-1", "tiao-2", "tiao-3", "tiao-4", "tiao-5", "tiao-6", "tiao-7", "tiao-8", "tong-1", "tong-2"])],
        [...near, ...filler(["wan-4", "wan-5", "wan-6", "tiao-4", "tiao-5", "tiao-6", "wind-south", "wind-west", "wind-north", "tong-3", "tong-4"])],
        [...far, ...filler(["wan-7", "wan-8", "wan-9", "tiao-7", "tiao-8", "tiao-9", "wind-south", "wind-north", "tong-5", "tong-6", "wan-3"])],
        filler(["tong-1", "tong-2", "tong-3", "wan-2", "wan-3", "wan-4", "tiao-2", "tiao-3", "tiao-4", "wind-west", "wind-north", "wan-6", "tiao-6"]),
      ],
    });
    game2.discard(0, left.id);
    game2.peng(2);
    game2.peng(1);
    expect(game2.current).toBe(1);
    expect(game2.meldCountOf(2)).toBe(0);

    const winningTile = T("wan-5");
    const game3 = engine();
    game3.loadPosition({
      wildKey: "wind-east",
      current: 0,
      wall: [],
      hands: [
        [winningTile, ...filler(["tiao-1", "tiao-2", "tiao-3", "tiao-4", "tiao-5", "tiao-6", "tiao-7", "tiao-8", "tiao-9", "tong-1", "tong-2", "tong-3", "tong-4"])],
        [T("wan-5")],
        [T("wan-5"), T("wan-5"), ...filler(["wan-1", "wan-2", "wan-3", "tiao-1", "tiao-2", "tiao-3", "tong-5", "tong-6", "tong-7", "wind-south", "wind-west"])],
        filler(["tong-8", "tong-9", "wan-9", "tiao-8", "tiao-9", "wan-8", "wind-north", "wind-south", "tong-1", "tiao-4", "wan-4", "tong-2", "tiao-5"]),
      ],
      melds: [[], pengs(["tong-1", "tong-2", "tong-3", "wind-west"]), [], []],
      flowers: [[], [T("flower-chun")], [], []],
    });
    game3.discard(0, winningTile.id);
    expect(game3.legal(1).hu).toBe(true);
    expect(game3.legal(2).peng).toBe(true);
    game3.peng(2);
    expect(game3.phase).toBe("claim");
    game3.hu(1);
    expect(game3.phase).toBe("end");
    expect(game3.result?.winner).toBe(1);
    expect(game3.result?.fans.map((item) => item.name)).toContain("大吊");
    expect(game3.result?.selfDraw).toBe(false);
    expect(game3.scores.reduce((sum, value) => sum + value, 0)).toBe(0);
    game3.nextRound();
    expect(game3.dealer).toBe(1);
    expect(game3.round).toBe(2);
  });

  it("补杠不抢杠，杠后补的是牌尾", () => {
    const game = engine();
    const extra = T("wan-2");
    const tail = T("tiao-9");
    const head = T("tiao-8");
    game.loadPosition({
      wildKey: "wind-east",
      current: 0,
      wall: [head, tail],
      justDrawnId: extra.id,
      baotouBeforeDraw: false,
      hands: [
        [extra, ...filler(["wan-1", "wan-3", "wan-4", "wan-5", "wan-6", "wan-7", "wan-8", "wan-9", "tong-1", "tong-2", "tong-3", "tiao-1", "tiao-2"])],
        [T("wan-2")],
        filler(["tong-4", "tong-5", "tong-6", "tiao-3", "tiao-4", "tiao-5", "wind-south", "wind-west", "wind-north", "wan-9", "tong-7", "tong-8", "tong-9"]),
        filler(["tiao-6", "tiao-7", "wan-8", "wan-7", "tong-9", "tong-8", "wind-south", "wind-north", "wan-6", "tiao-5", "tong-4", "wan-4", "tiao-3"]),
      ],
      melds: [pengs(["wan-2"]).slice(0, 1), pengs(["tong-1", "tong-2", "tong-3", "wind-south"]), [], []],
    });
    game.jiaGang(0, "wan-2");
    expect(game.phase).toBe("turn");
    expect(game.current).toBe(0);
    expect(game.result).toBeNull();
    expect(game.handOf(0).map((tile) => tile.id)).toContain(tail.id);
    expect(game.handOf(0).map((tile) => tile.id)).not.toContain(head.id);
    expect(game.wall.map((tile) => tile.id)).toEqual([head.id]);
  });

  it("爆头听牌时开杠再胡，记杠开和杠爆", () => {
    const game = engine();
    const drawn = T("wan-1");
    const replacement = T("wan-9");
    const hand = [
      drawn,
      ...repeat("wan-1", 3),
      ...tiles(["tong-1", "tong-2", "tong-3", "tong-4", "tong-5", "tong-6", "tong-7", "tong-8", "tong-9"]),
      T("wind-east"),
    ];
    game.loadPosition({
      wildKey: "wind-east",
      current: 0,
      hands: [hand, repeat("wan-2", 13), repeat("wan-3", 13), repeat("wan-4", 13)],
      wall: [replacement],
      justDrawnId: drawn.id,
      baotouBeforeDraw: true,
    });
    expect(game.legal(0).hu).toBe(true);
    expect(game.legal(0).anGangs).toContain("wan-1");
    game.anGang(0, "wan-1");
    expect(game.legal(0).hu).toBe(true);
    game.hu(0);
    expect(game.result?.fans.map((item) => item.name)).toEqual(["爆头", "杠开", "杠爆"]);
    expect(game.result?.hua).toBe(8);
    expect(game.result?.payments[0]).toBe(8 * 3 * 3);
    expect(game.scores.reduce((sum, value) => sum + value, 0)).toBe(0);
  });
});

describe("飘财限制", () => {
  it("能胡且有两张财神时打出财神算飘，之后平胡不行，爆头或杠开可以", () => {
    const game = engine();
    const wilds = repeat("wind-east", 2);
    const hand = [
      ...tiles([
        "wan-1", "wan-2", "wan-3",
        "wan-4", "wan-5", "wan-6",
        "wan-7", "wan-8", "wan-9",
        "tong-1", "tong-2", "tong-3",
      ]),
      ...wilds,
    ];
    game.loadPosition({
      wildKey: "wind-east",
      current: 0,
      hands: [hand, repeat("wan-9", 13), repeat("tong-9", 13), repeat("tiao-9", 13)],
      wall: repeat("wan-8", 6),
      justDrawnId: wilds[1]!.id,
    });
    expect(game.legal(0).hu).toBe(true);
    expect(game.legal(0).piao).toBe(true);
    game.piao(0);
    expect(game.view(0).seats[0]!.piaoCount).toBe(1);
    expect(game.view(0).seats[0]!.piaoLock).toBe(true);

    const blocked = engine();
    const plain = pingHuHand();
    blocked.loadPosition({
      wildKey: "wind-east",
      current: 0,
      hands: [plain, repeat("wan-2", 13), repeat("wan-3", 13), repeat("wan-4", 13)],
      justDrawnId: plain[0]!.id,
      piaoLock: [true, false, false, false],
      piaoCount: [1, 0, 0, 0],
      discardedWilds: [1, 0, 0, 0],
      flowers: [[T("flower-lan")], [], [], []],
    });
    expect(blocked.legal(0).hu).toBe(false);
    blocked.loadPosition({
      wildKey: "wind-east",
      current: 0,
      hands: [plain, repeat("wan-2", 13), repeat("wan-3", 13), repeat("wan-4", 13)],
      justDrawnId: plain[0]!.id,
      piaoLock: [true, false, false, false],
      piaoCount: [1, 0, 0, 0],
      discardedWilds: [1, 0, 0, 0],
      gangChain: true,
      flowers: [[T("flower-lan")], [], [], []],
    });
    expect(blocked.legal(0).hu).toBe(true);
    blocked.hu(0);
    expect(blocked.result?.fans.map((item) => item.name)).toEqual(["无财自摸", "杠开", "飘财"]);

    const ready = engine();
    const listen = [
      ...tiles(["wan-1", "wan-2", "wan-3", "wan-4", "wan-5", "wan-6", "wan-7", "wan-8", "wan-9", "tong-1", "tong-2", "tong-3"]),
      T("wind-east"),
      T("tiao-1"),
    ];
    const drawn = listen.find((tile) => tile.key === "tiao-1")!;
    ready.loadPosition({
      wildKey: "wind-east",
      current: 0,
      hands: [listen, repeat("wan-2", 13), repeat("wan-3", 13), repeat("wan-4", 13)],
      justDrawnId: drawn.id,
      piaoLock: [true, false, false, false],
      piaoCount: [2, 0, 0, 0],
    });
    expect(ready.legal(0).hu).toBe(true);
    ready.hu(0);
    expect(ready.result?.fans.map((item) => item.name)).toContain("双飘");
    expect(ready.result?.fans.map((item) => item.name)).toContain("爆头");
  });
});

describe("视角与托管对局", () => {
  it("别人的手牌不会出现在自己的视图里，结束后才摊牌", () => {
    const game = new Engine({
      names: ["甲", "乙", "丙", "丁"],
      settings,
      rng: mulberry32(3),
      dealer: 0,
    });
    const secret = game.handOf(1)[0]!;
    const mine = game.view(0);
    expect(mine.seats[1]!.hand).toBeNull();
    const visible = mine.seats.flatMap((seat) => [
      ...(seat.hand ?? []),
      ...seat.flowers,
      ...seat.discards,
      ...seat.melds.flatMap((meld) => meld.tiles),
    ]);
    expect(visible.map((tile) => tile.id)).not.toContain(secret.id);
    expect(mine.indicator.id).not.toBe(secret.id);
    expect(mine.wallLeft).toBeGreaterThan(0);
    expect("wall" in mine).toBe(false);
  });

  it("机器人能把随机牌局打完，并且分数始终为零和", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const game = new Engine({
        names: ["甲", "乙", "丙", "丁"],
        settings: { baseScore: 2, cap: 4, chengbao: true },
        rng: mulberry32(seed),
        dealer: seed % 4,
      });
      let guard = 0;
      while (game.phase !== "end") {
        if (++guard > 900) throw new Error(`seed ${seed} 没有结束`);
        if (game.phase === "turn") {
          const action = decide(game, game.current, "bot");
          if (!action) throw new Error(`seed ${seed} 无牌可出`);
          perform(game, game.current, action);
        } else {
          const seat = game.waitingSeats()[0];
          if (seat == null) throw new Error(`seed ${seed} 吃碰无人应答`);
          const action = decide(game, seat, "bot");
          if (!action) throw new Error(`seed ${seed} 无应答`);
          perform(game, seat, action);
        }
      }
      expect(game.scores.reduce((sum, value) => sum + value, 0), `seed ${seed}`).toBe(0);
    }
  });
});
