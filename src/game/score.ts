/**
 * 花 / 番 / 支付 / 承包.
 *
 * 无财无花（胡牌手里没有财神、没有打出的财神、也没有花牌）时，
 * 花数固定 40、番数底为 3（已含无财自摸），杠开/大吊等再叠加，然后封顶。
 * 否则花数逐项相加。风牌明杠/暗杠的花已含风刻，不再另加风刻 1 花。
 *
 * 承包（本实现，见 README）：
 * A 吃/碰/明杠 B 的牌满 3 次，称 A 承包 B。
 * A 胡：B 付 3 倍（承包）。B 胡：A 付 6 倍（反承包）。双向都满 3 次：负方付 9 倍。
 * 其余两家各付 1 倍。暗杠、补杠不计次数。
 */

import type { Tile } from "./tiles.ts";

export type MeldType = "chi" | "peng" | "minggang" | "angang" | "jiagang";

export interface ScoreMeld {
  type: MeldType;
  key: string;
}

export interface FanItem {
  name: string;
  value: number;
}

export interface ScoreInput {
  winner: number;
  baotou: boolean;
  dadiao: boolean;
  selfDraw: boolean;
  gangKai: boolean;
  gangBao: boolean;
  wildCount: number;
  flowerCount: number;
  discardedWilds: number;
  piaoCount: number;
  melds: readonly ScoreMeld[];
  concealed: readonly Tile[];
  baseScore: number;
  /** null = 不封顶 */
  cap: number | null;
  chengbao: boolean;
  /** claims[claimer][source] = times claimer took a tile from source */
  claims: readonly (readonly number[])[];
}

export interface Payer {
  seat: number;
  amount: number;
  mult: number;
  reason: string;
}

export interface ScoreResult {
  hua: number;
  fanRaw: number;
  fan: number;
  capped: boolean;
  fans: FanItem[];
  special: boolean;
  unit: number;
  payments: number[];
  multipliers: number[];
  payers: Payer[];
}

function windPungs(concealed: readonly Tile[], melds: readonly ScoreMeld[]): number {
  const counts = new Map<string, number>();
  for (const tile of concealed) {
    if (!tile.key.startsWith("wind-")) continue;
    counts.set(tile.key, (counts.get(tile.key) ?? 0) + 1);
  }
  let flowers = 0;
  for (const count of counts.values()) flowers += Math.floor(count / 3);
  for (const meld of melds) {
    if (meld.type === "peng" && meld.key.startsWith("wind-")) flowers += 1;
  }
  return flowers;
}

function gangFlowers(melds: readonly ScoreMeld[]): number {
  let flowers = 0;
  for (const meld of melds) {
    const wind = meld.key.startsWith("wind-");
    if (meld.type === "angang") flowers += wind ? 3 : 2;
    else if (meld.type === "minggang" || meld.type === "jiagang") flowers += wind ? 2 : 1;
  }
  return flowers;
}

export function relationMultiplier(
  winner: number,
  loser: number,
  claims: readonly (readonly number[])[],
  enabled: boolean,
): { mult: number; reason: string } {
  if (!enabled) return { mult: 1, reason: "" };
  const winnerAte = (claims[winner]?.[loser] ?? 0) >= 3;
  const loserAte = (claims[loser]?.[winner] ?? 0) >= 3;
  if (winnerAte && loserAte) return { mult: 9, reason: "互相承包×9" };
  if (winnerAte) return { mult: 3, reason: "承包×3" };
  if (loserAte) return { mult: 6, reason: "反承包×6" };
  return { mult: 1, reason: "" };
}

export function scoreHand(input: ScoreInput): ScoreResult {
  const special =
    input.wildCount === 0 && input.flowerCount === 0 && input.discardedWilds === 0;
  const fans: FanItem[] = [];
  let hua: number;
  if (special) {
    hua = 40;
    fans.push({ name: "无财无花", value: 3 });
  } else {
    hua =
      5 +
      input.wildCount +
      input.flowerCount +
      input.discardedWilds +
      windPungs(input.concealed, input.melds) +
      gangFlowers(input.melds);
    if (input.selfDraw && input.wildCount === 0) fans.push({ name: "无财自摸", value: 1 });
  }
  if (input.baotou) fans.push({ name: "爆头", value: 1 });
  if (input.gangKai) fans.push({ name: "杠开", value: 1 });
  if (input.dadiao) fans.push({ name: "大吊", value: 1 });
  if (input.piaoCount >= 3) fans.push({ name: "三飘", value: 3 });
  else if (input.piaoCount === 2) fans.push({ name: "双飘", value: 2 });
  else if (input.piaoCount === 1) fans.push({ name: "飘财", value: 1 });
  if (input.wildCount >= 4) fans.push({ name: "四财神齐", value: 1 });
  if (input.gangBao) fans.push({ name: "杠爆", value: 1 });

  const fanRaw = fans.reduce((sum, item) => sum + item.value, 0);
  const cap = input.cap;
  const capped = cap != null && fanRaw > cap;
  const fan = cap == null ? fanRaw : Math.min(fanRaw, cap);
  const unit = hua * fan * input.baseScore;

  const payments = [0, 0, 0, 0];
  const multipliers = [0, 0, 0, 0];
  const payers: Payer[] = [];
  let total = 0;
  for (let seat = 0; seat < 4; seat++) {
    if (seat === input.winner) continue;
    const rel = relationMultiplier(input.winner, seat, input.claims, input.chengbao);
    const amount = unit * rel.mult;
    multipliers[seat] = rel.mult;
    payments[seat] = -amount;
    total += amount;
    payers.push({ seat, amount, mult: rel.mult, reason: rel.reason });
  }
  payments[input.winner] = total;
  return { hua, fanRaw, fan, capped, fans, special, unit, payments, multipliers, payers };
}
