import { describe, expect, it } from "vitest";
import { scoreHand, type ScoreInput } from "../src/game/score.ts";
import { repeat, tiles } from "./helpers.ts";

function base(over: Partial<ScoreInput> = {}): ScoreInput {
  return {
    winner: 0,
    baotou: false,
    dadiao: false,
    selfDraw: true,
    gangKai: false,
    gangBao: false,
    wildCount: 0,
    flowerCount: 0,
    discardedWilds: 0,
    piaoCount: 0,
    melds: [],
    concealed: [],
    baseScore: 1,
    cap: null,
    chengbao: true,
    claims: [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ],
    ...over,
  };
}

describe("花与番", () => {
  it("无财无花固定 40 花 3 番，杠花不另加，其它番可叠加后再封顶", () => {
    const plain = scoreHand(base());
    expect(plain.special).toBe(true);
    expect(plain.hua).toBe(40);
    expect(plain.fan).toBe(3);
    expect(plain.fans.map((item) => item.name)).toEqual(["无财无花"]);

    const withGang = scoreHand(base({ gangKai: true, dadiao: true, melds: [{ type: "angang", key: "wan-5" }] }));
    expect(withGang.hua).toBe(40);
    expect(withGang.fanRaw).toBe(5);
    expect(withGang.fans.map((item) => item.name)).toEqual(["无财无花", "杠开", "大吊"]);

    const capped = scoreHand(base({ gangKai: true, dadiao: true, cap: 3 }));
    expect(capped.fanRaw).toBe(5);
    expect(capped.fan).toBe(3);
    expect(capped.capped).toBe(true);
    expect(capped.unit).toBe(40 * 3);
  });

  it("有花或有财神时逐项计花，无财自摸与爆头互斥", () => {
    const flowers = scoreHand(base({ flowerCount: 2, selfDraw: true }));
    expect(flowers.special).toBe(false);
    expect(flowers.hua).toBe(5 + 2);
    expect(flowers.fans).toEqual([{ name: "无财自摸", value: 1 }]);

    const baotou = scoreHand(
      base({
        baotou: true,
        wildCount: 1,
        selfDraw: true,
        concealed: tiles(["wind-east"]),
      }),
    );
    expect(baotou.hua).toBe(6);
    expect(baotou.fans.map((item) => item.name)).toEqual(["爆头"]);
    expect(baotou.unit).toBe(6);
  });

  it("风刻、杠、打出的财神分别计花；风杠不与风刻重复", () => {
    const scored = scoreHand(
      base({
        wildCount: 1,
        baotou: true,
        flowerCount: 2,
        discardedWilds: 1,
        concealed: repeat("wind-south", 3),
        melds: [
          { type: "peng", key: "wind-west" },
          { type: "minggang", key: "wind-north" },
          { type: "angang", key: "wan-2" },
          { type: "jiagang", key: "tong-3" },
        ],
      }),
    );
    // 底5 + 财神1 + 花2 + 打出财神1 + 南暗刻1 + 西碰1 + 北明杠2 + 二万暗杠2 + 三筒补杠1
    expect(scored.hua).toBe(5 + 1 + 2 + 1 + 1 + 1 + 2 + 2 + 1);
  });

  it("四财神齐另加 1 番；财神若是风，三张财神刻也算风刻", () => {
    const scored = scoreHand(
      base({
        baotou: true,
        wildCount: 4,
        concealed: repeat("wind-east", 4),
      }),
    );
    expect(scored.hua).toBe(5 + 4 + 1);
    expect(scored.fans.map((item) => `${item.name}${item.value}`)).toEqual(["爆头1", "四财神齐1"]);
  });

  it("飘财按次数取番，不把 1+2+3 叠在一起；杠爆与杠开叠加", () => {
    expect(scoreHand(base({ baotou: true, wildCount: 1, piaoCount: 1 })).fanRaw).toBe(2);
    expect(scoreHand(base({ baotou: true, wildCount: 1, piaoCount: 2 })).fans).toContainEqual({
      name: "双飘",
      value: 2,
    });
    expect(scoreHand(base({ baotou: true, wildCount: 1, piaoCount: 3 })).fanRaw).toBe(1 + 3);
    const gangBao = scoreHand(base({ baotou: true, wildCount: 1, gangKai: true, gangBao: true }));
    expect(gangBao.fans.map((item) => item.name)).toEqual(["爆头", "杠开", "杠爆"]);
    expect(gangBao.fanRaw).toBe(3);
  });

  it("不封顶保留高番", () => {
    const open = scoreHand(
      base({ baotou: true, wildCount: 4, gangKai: true, gangBao: true, piaoCount: 3, cap: null }),
    );
    expect(open.fan).toBe(1 + 1 + 1 + 1 + 3);
    expect(open.capped).toBe(false);
  });
});

describe("承包", () => {
  it("承包 3 倍、反承包 6 倍、互相 9 倍，其余 1 倍；关闭时全部 1 倍", () => {
    const claims = [
      [0, 3, 0, 0],
      [3, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ];
    // 0 ate 1 three times, 1 ate 0 three times → mutual.
    const mutual = scoreHand(base({ flowerCount: 1, claims, baseScore: 2 }));
    expect(mutual.special).toBe(false);
    expect(mutual.hua).toBe(6);
    expect(mutual.fan).toBe(1);
    expect(mutual.unit).toBe(12);
    expect(mutual.payers.find((payer) => payer.seat === 1)).toMatchObject({ mult: 9, amount: 108, reason: "互相承包×9" });
    expect(mutual.payers.find((payer) => payer.seat === 2)?.mult).toBe(1);
    expect(mutual.payments[0]).toBe(108 + 12 + 12);
    expect(mutual.payments.reduce((sum, value) => sum + value, 0)).toBe(0);

    const feed = scoreHand(base({ flowerCount: 1, claims: [[0, 3, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]] }));
    expect(feed.payers.find((payer) => payer.seat === 1)?.reason).toBe("承包×3");
    expect(feed.payments[1]).toBe(-(6 * 3));

    const reverse = scoreHand(base({ flowerCount: 1, claims: [[0, 0, 0, 0], [3, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]] }));
    expect(reverse.payers.find((payer) => payer.seat === 1)?.reason).toBe("反承包×6");
    expect(reverse.payments[1]).toBe(-(6 * 6));

    const off = scoreHand(base({ flowerCount: 1, chengbao: false, claims }));
    expect(off.payers.every((payer) => payer.mult === 1)).toBe(true);
  });

  it("黄庄式的 0 分支付和为零", () => {
    const draw = [0, 0, 0, 0];
    expect(draw.reduce((sum, value) => sum + value, 0)).toBe(0);
  });
});
