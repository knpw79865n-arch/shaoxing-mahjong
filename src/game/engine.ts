/**
 * Authoritative round engine. Clients never shuffle, deal, or score.
 * Flowers (中发白 + 春夏秋冬梅兰竹菊) are replaced from the tail:
 * dealer at the start; others when their turn begins, before the head draw.
 */

import { scoreHand, type MeldType, type ScoreResult } from "./score.ts";
import {
  buildDealWall,
  caiShenFromIndicator,
  createDeck,
  isFlowerKey,
  makeTile,
  mulberry32,
  shuffle,
  tileLabel,
  type Rng,
  type Tile,
} from "./tiles.ts";
import {
  evaluateDadiaoRon,
  evaluateSelfDraw,
  isBaotouReady,
  type WinEval,
} from "./win.ts";

export interface Meld {
  type: MeldType;
  key: string;
  tiles: Tile[];
  fromSeat: number | null;
}

export interface Settings {
  baseScore: number;
  /** null = 不封顶 */
  cap: number | null;
  chengbao: boolean;
}

export interface LegalChi {
  ids: [number, number];
  label: string;
}

export interface Legal {
  hu: boolean;
  piao: boolean;
  discard: boolean;
  anGangs: string[];
  jiaGangs: string[];
  pass: boolean;
  peng: boolean;
  mingGang: boolean;
  chi: LegalChi[];
}

export interface TileView {
  id: number;
  key: string;
  label: string;
  category: Tile["category"];
}

export interface SeatView {
  name: string;
  score: number;
  handCount: number;
  hand: TileView[] | null;
  melds: { type: MeldType; key: string; tiles: TileView[]; fromSeat: number | null }[];
  flowers: TileView[];
  discards: TileView[];
  piaoCount: number;
  piaoLock: boolean;
  discardedWilds: number;
}

export interface ResultView {
  kind: "win" | "draw";
  winner: number | null;
  selfDraw: boolean;
  fromSeat: number | null;
  hua: number;
  fan: number;
  fanRaw: number;
  fans: { name: string; value: number }[];
  special: boolean;
  unit: number;
  payments: number[];
  payers: ScoreResult["payers"];
  capped: boolean;
}

export interface HistoryEntry {
  round: number;
  kind: "win" | "draw";
  text: string;
  payments: number[];
}

export interface RelationView {
  claimer: number;
  source: number;
  count: number;
}

export interface EngineView {
  mode: "game";
  phase: "turn" | "claim" | "end";
  round: number;
  dealer: number;
  current: number;
  you: number;
  wildKey: string;
  wildLabel: string;
  indicator: TileView;
  wallLeft: number;
  dice: [number, number];
  settings: Settings;
  seats: SeatView[];
  lastDiscard: { tile: TileView; seat: number } | null;
  legal: Legal | null;
  result: ResultView | null;
  log: string[];
  relations: RelationView[];
  history: HistoryEntry[];
  scores: number[];
}

interface ClaimResponse {
  kind: "hu" | "pass" | "peng" | "minggang" | "chi";
  ids?: [number, number];
}

interface PendingClaim {
  tile: Tile;
  seat: number;
  responses: (ClaimResponse | null)[];
  canHu: boolean[];
}

function emptyClaims(): number[][] {
  return [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];
}

function viewTile(tile: Tile): TileView {
  return { id: tile.id, key: tile.key, label: tile.label, category: tile.category };
}

export function sortTiles(tiles: readonly Tile[], wildKey: string): Tile[] {
  const rank = (tile: Tile): number => {
    if (tile.key === wildKey) return 0;
    if (tile.category === "suit" && tile.suit === "wan") return 100 + (tile.rank ?? 0);
    if (tile.category === "suit" && tile.suit === "tong") return 200 + (tile.rank ?? 0);
    if (tile.category === "suit" && tile.suit === "tiao") return 300 + (tile.rank ?? 0);
    if (tile.category === "wind") {
      return 400 + ["east", "south", "west", "north"].indexOf(tile.wind ?? "");
    }
    return 900;
  };
  return tiles.slice().sort((a, b) => rank(a) - rank(b) || a.id - b.id);
}

export interface PositionFixture {
  wildKey: string;
  hands: Tile[][];
  current: number;
  indicator?: Tile;
  melds?: Meld[][];
  flowers?: Tile[][];
  wall?: Tile[];
  discards?: Tile[][];
  justDrawnId?: number | null;
  allowHu?: boolean;
  baotouBeforeDraw?: boolean;
  gangChain?: boolean;
  gangBao?: boolean;
  claims?: number[][];
  piaoLock?: boolean[];
  piaoCount?: number[];
  discardedWilds?: number[];
  dealer?: number;
}

export class Engine {
  readonly names: string[];
  readonly settings: Settings;
  readonly rng: Rng;
  scores: number[] = [0, 0, 0, 0];
  round = 0;
  dealer: number;
  phase: "turn" | "claim" | "end" = "turn";
  current = 0;
  wall: Tile[] = [];
  indicator!: Tile;
  wildKey = "wind-east";
  dice: [number, number] = [1, 1];
  log: string[] = [];
  history: HistoryEntry[] = [];
  result: ResultView | null = null;

  private hands: Tile[][] = [[], [], [], []];
  private melds: Meld[][] = [[], [], [], []];
  private flowers: Tile[][] = [[], [], [], []];
  private discards: Tile[][] = [[], [], [], []];
  private claims = emptyClaims();
  private piaoCount = [0, 0, 0, 0];
  private piaoLock = [false, false, false, false];
  private discardedWilds = [0, 0, 0, 0];
  private justDrawnId: number | null = null;
  private allowHu = true;
  private baotouBeforeDraw = false;
  private gangChain = false;
  private gangBao = false;
  private lastDiscard: { tile: Tile; seat: number } | null = null;
  private pending: PendingClaim | null = null;
  private pendingDealer: number | null = null;

  constructor(opts: {
    names: string[];
    settings: Settings;
    rng?: Rng;
    dealer?: number;
    autostart?: boolean;
  }) {
    if (opts.names.length !== 4) throw new Error("需要四位玩家");
    this.names = opts.names.slice();
    this.settings = opts.settings;
    this.rng = opts.rng ?? Math.random;
    this.dealer = opts.dealer ?? Math.floor(this.rng() * 4);
    if (opts.autostart !== false) this.startRound();
  }

  handOf(seat: number): readonly Tile[] {
    return this.hands[seat] ?? [];
  }

  meldCountOf(seat: number): number {
    return this.melds[seat]?.length ?? 0;
  }

  waitingSeats(): number[] {
    if (this.phase !== "claim" || !this.pending) return [];
    const seats: number[] = [];
    for (let seat = 0; seat < 4; seat++) {
      if (this.pending.responses[seat] == null) seats.push(seat);
    }
    return seats;
  }

  startRound(): void {
    this.round += 1;
    this.resetTables();
    const deck = shuffle(createDeck(), this.rng);
    const indicator = deck.pop();
    if (!indicator) throw new Error("牌墙不足");
    this.indicator = indicator;
    this.wildKey = caiShenFromIndicator(indicator.key);
    this.wall = deck;
    this.dice = [1 + Math.floor(this.rng() * 6), 1 + Math.floor(this.rng() * 6)];
    this.pushLog(
      `第${this.round}局 庄家 ${this.names[this.dealer]} 骰子 ${this.dice[0]}、${this.dice[1]}`,
    );
    this.deal();
    this.pushLog(`翻牌 ${this.indicator.label}，财神 ${tileLabel(this.wildKey)}`);
    this.beginTurn(this.dealer, true);
  }

  /** Test / scripted wall. `wall` is head-first and does not include the indicator. */
  beginWithWall(opts: {
    dealer: number;
    indicator: Tile;
    wall: Tile[];
    dice?: [number, number];
  }): void {
    this.dealer = opts.dealer;
    this.round += 1;
    this.resetTables();
    this.indicator = opts.indicator;
    this.wildKey = caiShenFromIndicator(opts.indicator.key);
    this.wall = opts.wall.slice();
    this.dice = opts.dice ?? [1, 1];
    this.deal();
    this.pushLog(`翻牌 ${this.indicator.label}，财神 ${tileLabel(this.wildKey)}`);
    this.beginTurn(this.dealer, true);
  }

  loadPosition(pos: PositionFixture): void {
    this.resetTables();
    this.wildKey = pos.wildKey;
    this.indicator =
      pos.indicator ??
      makeTile(pos.wildKey === "wind-east" ? "flower-zhong" : "wan-1");
    this.hands = pos.hands.map((hand) => hand.slice());
    this.melds = (pos.melds ?? [[], [], [], []]).map((row) => row.map((meld) => ({ ...meld, tiles: meld.tiles.slice() })));
    this.flowers = (pos.flowers ?? [[], [], [], []]).map((row) => row.slice());
    this.discards = (pos.discards ?? [[], [], [], []]).map((row) => row.slice());
    this.wall = (pos.wall ?? []).slice();
    this.current = pos.current;
    this.phase = "turn";
    this.justDrawnId = pos.justDrawnId ?? null;
    this.allowHu = pos.allowHu ?? true;
    this.baotouBeforeDraw = pos.baotouBeforeDraw ?? false;
    this.gangChain = pos.gangChain ?? false;
    this.gangBao = pos.gangBao ?? false;
    this.claims = pos.claims ? pos.claims.map((row) => row.slice()) : emptyClaims();
    this.piaoLock = (pos.piaoLock ?? [false, false, false, false]).slice();
    this.piaoCount = (pos.piaoCount ?? [0, 0, 0, 0]).slice();
    this.discardedWilds = (pos.discardedWilds ?? [0, 0, 0, 0]).slice();
    if (pos.dealer != null) this.dealer = pos.dealer;
    if (this.round === 0) this.round = 1;
    this.result = null;
    this.pending = null;
    this.lastDiscard = null;
  }

  nextRound(): void {
    if (this.phase !== "end") throw new Error("本局还没结束");
    if (this.pendingDealer != null) this.dealer = this.pendingDealer;
    this.startRound();
  }

  legal(seat: number): Legal {
    const empty: Legal = {
      hu: false,
      piao: false,
      discard: false,
      anGangs: [],
      jiaGangs: [],
      pass: false,
      peng: false,
      mingGang: false,
      chi: [],
    };
    if (this.phase === "end") return empty;
    if (this.phase === "turn") {
      if (seat !== this.current) return empty;
      return this.turnLegal(seat);
    }
    if (!this.pending || this.pending.responses[seat] != null) return empty;
    if (seat === this.pending.seat) return empty;
    return this.claimLegal(seat, this.pending.tile);
  }

  discard(seat: number, tileId: number): void {
    this.assertTurn(seat);
    const tile = this.hands[seat]?.find((item) => item.id === tileId);
    if (!tile) throw new Error("没有这张牌");
    if (tile.category === "flower") throw new Error("花牌会自动补上");
    const wildCount = this.wildCount(seat);
    const raw = this.rawSelfWin(seat);
    const asPiao =
      tile.key === this.wildKey && !!raw?.win && wildCount >= 2 && this.allowHu;
    this.discardTile(seat, tileId, asPiao);
  }

  piao(seat: number): void {
    this.assertTurn(seat);
    if (!this.turnLegal(seat).piao) throw new Error("当前不能飘财");
    const tile = this.hands[seat]?.find((item) => item.key === this.wildKey);
    if (!tile) throw new Error("没有财神");
    this.discardTile(seat, tile.id, true);
  }

  hu(seat: number): void {
    if (this.phase === "turn") {
      this.assertTurn(seat);
      const ev = this.legalSelfWin(seat);
      if (!ev) throw new Error("当前不能胡牌");
      this.settle(seat, true, null, ev);
      return;
    }
    if (this.phase === "claim") {
      this.respond(seat, { kind: "hu" });
      return;
    }
    throw new Error("当前不能胡牌");
  }

  pass(seat: number): void {
    if (this.phase !== "claim") throw new Error("现在不能过");
    this.respond(seat, { kind: "pass" });
  }

  peng(seat: number): void {
    if (this.phase !== "claim") throw new Error("现在不能碰");
    this.respond(seat, { kind: "peng" });
  }

  mingGang(seat: number): void {
    if (this.phase !== "claim") throw new Error("现在不能杠");
    this.respond(seat, { kind: "minggang" });
  }

  chi(seat: number, ids: [number, number]): void {
    if (this.phase !== "claim") throw new Error("现在不能吃");
    this.respond(seat, { kind: "chi", ids });
  }

  anGang(seat: number, key: string): void {
    this.assertTurn(seat);
    if (!this.allowHu) throw new Error("吃碰之后请先出牌");
    if (key === this.wildKey || isFlowerKey(key)) throw new Error("这张牌不能杠");
    const tiles = (this.hands[seat] ?? []).filter((tile) => tile.key === key);
    if (tiles.length < 4) throw new Error("不能暗杠");
    const taken = tiles.slice(0, 4);
    this.hands[seat] = (this.hands[seat] ?? []).filter((tile) => !taken.includes(tile));
    this.melds[seat]?.push({ type: "angang", key, tiles: taken, fromSeat: null });
    this.pushLog(`${this.names[seat]} 暗杠 ${taken[0]!.label}`);
    this.afterGang(seat, true);
  }

  jiaGang(seat: number, key: string): void {
    this.assertTurn(seat);
    if (!this.allowHu) throw new Error("吃碰之后请先出牌");
    if (key === this.wildKey || isFlowerKey(key)) throw new Error("财神不能杠");
    const meld = this.melds[seat]?.find((item) => item.type === "peng" && item.key === key);
    const idx = (this.hands[seat] ?? []).findIndex((tile) => tile.key === key);
    if (!meld || idx < 0) throw new Error("不能补杠");
    const tile = this.hands[seat]!.splice(idx, 1)[0]!;
    meld.tiles.push(tile);
    meld.type = "jiagang";
    this.pushLog(`${this.names[seat]} 补杠 ${tile.label}`);
    // 不抢杠: the added tile is never offered to the table.
    this.afterGang(seat, true);
  }

  view(seat: number): EngineView {
    const reveal = this.phase === "end";
    return {
      mode: "game",
      phase: this.phase,
      round: this.round,
      dealer: this.dealer,
      current: this.current,
      you: seat,
      wildKey: this.wildKey,
      wildLabel: tileLabel(this.wildKey),
      indicator: viewTile(this.indicator),
      wallLeft: this.wall.length,
      dice: this.dice,
      settings: this.settings,
      seats: [0, 1, 2, 3].map((i) => this.seatView(i, reveal || i === seat)),
      lastDiscard: this.lastDiscard
        ? { tile: viewTile(this.lastDiscard.tile), seat: this.lastDiscard.seat }
        : null,
      legal: this.phase === "end" ? null : this.legal(seat),
      result: this.result,
      log: this.log.slice(-12),
      relations: this.relationViews(),
      history: this.history.slice(-12),
      scores: this.scores.slice(),
    };
  }

  private seatView(seat: number, showHand: boolean): SeatView {
    const hand = sortTiles(this.hands[seat] ?? [], this.wildKey);
    return {
      name: this.names[seat] ?? "",
      score: this.scores[seat] ?? 0,
      handCount: hand.length,
      hand: showHand ? hand.map(viewTile) : null,
      melds: (this.melds[seat] ?? []).map((meld) => ({
        type: meld.type,
        key: meld.key,
        tiles: meld.tiles.map(viewTile),
        fromSeat: meld.fromSeat,
      })),
      flowers: (this.flowers[seat] ?? []).map(viewTile),
      discards: (this.discards[seat] ?? []).map(viewTile),
      piaoCount: this.piaoCount[seat] ?? 0,
      piaoLock: this.piaoLock[seat] ?? false,
      discardedWilds: this.discardedWilds[seat] ?? 0,
    };
  }

  private relationViews(): RelationView[] {
    const list: RelationView[] = [];
    for (let claimer = 0; claimer < 4; claimer++) {
      for (let source = 0; source < 4; source++) {
        const count = this.claims[claimer]?.[source] ?? 0;
        if (count > 0) list.push({ claimer, source, count });
      }
    }
    return list;
  }

  private resetTables(): void {
    this.hands = [[], [], [], []];
    this.melds = [[], [], [], []];
    this.flowers = [[], [], [], []];
    this.discards = [[], [], [], []];
    this.claims = emptyClaims();
    this.piaoCount = [0, 0, 0, 0];
    this.piaoLock = [false, false, false, false];
    this.discardedWilds = [0, 0, 0, 0];
    this.justDrawnId = null;
    this.allowHu = true;
    this.baotouBeforeDraw = false;
    this.gangChain = false;
    this.gangBao = false;
    this.lastDiscard = null;
    this.pending = null;
    this.result = null;
    this.phase = "turn";
  }

  private deal(): void {
    for (let i = 0; i < 13; i++) {
      for (let step = 0; step < 4; step++) {
        const seat = (this.dealer + step) % 4;
        const tile = this.wall.shift();
        if (!tile) throw new Error("牌墙不足");
        this.hands[seat]!.push(tile);
      }
    }
    const extra = this.wall.shift();
    if (!extra) throw new Error("牌墙不足");
    this.hands[this.dealer]!.push(extra);
  }

  private isOver(): boolean {
    return this.phase === "end";
  }

  private beginTurn(seat: number, openingDealer: boolean): void {
    this.current = seat;
    this.phase = "turn";
    this.pending = null;
    this.gangChain = false;
    this.gangBao = false;
    this.allowHu = true;
    this.justDrawnId = null;
    this.lastDiscard = null;
    this.replaceFlowers(seat);
    if (this.isOver()) return;
    if (!openingDealer) {
      this.baotouBeforeDraw = isBaotouReady(
        this.hands[seat] ?? [],
        this.melds[seat]?.length ?? 0,
        this.wildKey,
      );
      const tile = this.wall.shift();
      if (!tile) {
        this.endDraw();
        return;
      }
      this.hands[seat]!.push(tile);
      this.justDrawnId = tile.id;
      this.replaceFlowers(seat);
    } else {
      this.baotouBeforeDraw = false;
    }
  }

  private replaceFlowers(seat: number): void {
    let guard = 0;
    while (guard++ < 80) {
      const hand = this.hands[seat] ?? [];
      const idx = hand.findIndex((tile) => tile.category === "flower");
      if (idx < 0) return;
      const flower = hand.splice(idx, 1)[0]!;
      this.flowers[seat]!.push(flower);
      const replacement = this.wall.pop();
      if (!replacement) {
        this.pushLog(`${this.names[seat]} 补花 ${flower.label}，牌墙已尽`);
        this.endDraw();
        return;
      }
      hand.push(replacement);
      this.justDrawnId = replacement.id;
      this.pushLog(`${this.names[seat]} 补花 ${flower.label}`);
    }
  }

  private afterGang(seat: number, fromOwnDraw: boolean): void {
    if (!this.gangChain) this.gangBao = fromOwnDraw && this.baotouBeforeDraw;
    this.gangChain = true;
    this.current = seat;
    this.phase = "turn";
    this.allowHu = true;
    this.pending = null;
    this.lastDiscard = null;
    const tile = this.wall.pop();
    if (!tile) {
      this.endDraw();
      return;
    }
    this.hands[seat]!.push(tile);
    this.justDrawnId = tile.id;
    this.pushLog(`${this.names[seat]} 杠后补牌`);
    this.replaceFlowers(seat);
  }

  private discardTile(seat: number, tileId: number, asPiao: boolean): void {
    const hand = this.hands[seat] ?? [];
    const idx = hand.findIndex((tile) => tile.id === tileId);
    if (idx < 0) throw new Error("没有这张牌");
    const tile = hand.splice(idx, 1)[0]!;
    this.discards[seat]!.push(tile);
    this.lastDiscard = { tile, seat };
    this.justDrawnId = null;
    if (tile.key === this.wildKey) this.discardedWilds[seat] = (this.discardedWilds[seat] ?? 0) + 1;
    if (asPiao) {
      this.piaoCount[seat] = (this.piaoCount[seat] ?? 0) + 1;
      this.piaoLock[seat] = true;
      const n = this.piaoCount[seat] ?? 1;
      const name = n >= 3 ? "三飘" : n === 2 ? "双飘" : "飘财";
      this.pushLog(`${this.names[seat]} ${name}（打出财神）`);
    } else if (tile.key === this.wildKey) {
      this.pushLog(`${this.names[seat]} 打出财神 ${tile.label}`);
    } else {
      this.pushLog(`${this.names[seat]} 打出 ${tile.label}`);
    }
    this.gangChain = false;
    this.gangBao = false;
    if (tile.key === this.wildKey) {
      this.advance();
      return;
    }
    this.openClaims(tile, seat);
  }

  private openClaims(tile: Tile, seat: number): void {
    const responses: (ClaimResponse | null)[] = [null, null, null, null];
    const canHu = [false, false, false, false];
    responses[seat] = { kind: "pass" };
    for (let other = 0; other < 4; other++) {
      if (other === seat) continue;
      const legal = this.claimLegal(other, tile);
      canHu[other] = legal.hu;
      const canAct = legal.hu || legal.peng || legal.mingGang || legal.chi.length > 0;
      if (!canAct) responses[other] = { kind: "pass" };
    }
    this.pending = { tile, seat, responses, canHu };
    this.phase = "claim";
    this.current = seat;
    this.maybeResolveClaim();
  }

  private respond(seat: number, response: ClaimResponse): void {
    const pending = this.pending;
    if (this.phase !== "claim" || !pending) throw new Error("现在不能操作");
    if (pending.responses[seat] != null) throw new Error("已经操作过了");
    const legal = this.claimLegal(seat, pending.tile);
    if (response.kind === "hu" && !legal.hu) throw new Error("不能胡这张牌");
    if (response.kind === "peng" && !legal.peng) throw new Error("不能碰");
    if (response.kind === "minggang" && !legal.mingGang) throw new Error("不能杠");
    if (response.kind === "chi") {
      const ids = response.ids;
      const matches =
        !!ids &&
        legal.chi.some(
          (opt) =>
            (opt.ids[0] === ids[0] && opt.ids[1] === ids[1]) ||
            (opt.ids[0] === ids[1] && opt.ids[1] === ids[0]),
        );
      if (!matches) throw new Error("不能这样吃");
    }
    if (response.kind === "pass" && seat === pending.seat) throw new Error("不能过");
    pending.responses[seat] = response;
    this.maybeResolveClaim();
  }

  private maybeResolveClaim(): void {
    const pending = this.pending;
    if (!pending || this.phase !== "claim") return;
    const huSeats = [0, 1, 2, 3].filter((seat) => pending.canHu[seat]);
    const huChosen = huSeats.some((seat) => pending.responses[seat]?.kind === "hu");
    const huPending = huSeats.some((seat) => pending.responses[seat] == null);
    if (huChosen && !huPending) {
      this.resolveClaim();
      return;
    }
    if (pending.responses.every((response) => response != null)) this.resolveClaim();
  }

  private resolveClaim(): void {
    const pending = this.pending;
    if (!pending) return;
    const dist = (seat: number) => (seat - pending.seat + 4) % 4;
    const rank = (kind: string) =>
      kind === "hu" ? 0 : kind === "peng" || kind === "minggang" ? 1 : kind === "chi" ? 2 : 9;
    const acts = pending.responses.flatMap((response, seat) => {
      if (!response || response.kind === "pass") return [];
      return [{ ...response, seat }];
    });
    acts.sort((a, b) => rank(a.kind) - rank(b.kind) || dist(a.seat) - dist(b.seat));
    const chosen = acts[0];
    if (!chosen) {
      this.pending = null;
      this.advance();
      return;
    }
    if (chosen.kind === "hu") {
      const ev = this.ronWin(chosen.seat, pending.tile);
      if (!ev?.win) throw new Error("不能胡");
      this.discards[pending.seat]?.pop();
      this.hands[chosen.seat]!.push(pending.tile);
      this.settle(chosen.seat, false, pending.seat, ev);
      return;
    }
    if (chosen.kind === "peng") this.doPeng(chosen.seat, pending);
    else if (chosen.kind === "minggang") this.doMingGang(chosen.seat, pending);
    else if (chosen.kind === "chi") this.doChi(chosen.seat, pending, chosen.ids!);
  }

  private doPeng(seat: number, pending: PendingClaim): void {
    const key = pending.tile.key;
    const have = (this.hands[seat] ?? []).filter((tile) => tile.key === key);
    if (have.length < 2) throw new Error("不能碰");
    const taken = have.slice(0, 2);
    this.hands[seat] = (this.hands[seat] ?? []).filter((tile) => !taken.includes(tile));
    this.discards[pending.seat]?.pop();
    this.melds[seat]!.push({
      type: "peng",
      key,
      tiles: [...taken, pending.tile],
      fromSeat: pending.seat,
    });
    this.noteClaim(seat, pending.seat);
    this.pushLog(`${this.names[seat]} 碰 ${pending.tile.label}`);
    this.giveMeldTurn(seat);
  }

  private doMingGang(seat: number, pending: PendingClaim): void {
    const key = pending.tile.key;
    const have = (this.hands[seat] ?? []).filter((tile) => tile.key === key);
    if (have.length < 3) throw new Error("不能杠");
    const taken = have.slice(0, 3);
    this.hands[seat] = (this.hands[seat] ?? []).filter((tile) => !taken.includes(tile));
    this.discards[pending.seat]?.pop();
    this.melds[seat]!.push({
      type: "minggang",
      key,
      tiles: [...taken, pending.tile],
      fromSeat: pending.seat,
    });
    this.noteClaim(seat, pending.seat);
    this.pushLog(`${this.names[seat]} 明杠 ${pending.tile.label}`);
    this.pending = null;
    this.afterGang(seat, false);
  }

  private doChi(seat: number, pending: PendingClaim, ids: [number, number]): void {
    const taken = this.takeChi(seat, ids, pending.tile);
    this.hands[seat] = (this.hands[seat] ?? []).filter((tile) => !taken.includes(tile));
    this.discards[pending.seat]?.pop();
    const tiles = [...taken, pending.tile].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
    this.melds[seat]!.push({
      type: "chi",
      key: pending.tile.key,
      tiles,
      fromSeat: pending.seat,
    });
    this.noteClaim(seat, pending.seat);
    this.pushLog(`${this.names[seat]} 吃 ${tiles.map((tile) => tile.label).join("")}`);
    this.giveMeldTurn(seat);
  }

  private giveMeldTurn(seat: number): void {
    this.pending = null;
    this.lastDiscard = null;
    this.current = seat;
    this.phase = "turn";
    this.allowHu = false;
    this.gangChain = false;
    this.gangBao = false;
    this.justDrawnId = null;
    this.baotouBeforeDraw = false;
  }

  private noteClaim(claimer: number, source: number): void {
    const row = this.claims[claimer];
    if (!row) return;
    row[source] = (row[source] ?? 0) + 1;
    if (row[source] === 3) {
      this.pushLog(`承包：${this.names[claimer]} 已吃碰杠 ${this.names[source]} 三次`);
    }
  }

  private advance(): void {
    this.pending = null;
    this.beginTurn((this.current + 1) % 4, false);
  }

  private endDraw(): void {
    this.phase = "end";
    this.pending = null;
    this.pendingDealer = this.dealer;
    this.result = {
      kind: "draw",
      winner: null,
      selfDraw: false,
      fromSeat: null,
      hua: 0,
      fan: 0,
      fanRaw: 0,
      fans: [],
      special: false,
      unit: 0,
      payments: [0, 0, 0, 0],
      payers: [],
      capped: false,
    };
    this.history.push({
      round: this.round,
      kind: "draw",
      text: "黄庄，庄家连庄",
      payments: [0, 0, 0, 0],
    });
    this.pushLog("黄庄（流局），不计分，庄家连庄");
  }

  private settle(seat: number, selfDraw: boolean, fromSeat: number | null, ev: WinEval): void {
    const scored = scoreHand({
      winner: seat,
      baotou: ev.baotou,
      dadiao: ev.dadiao,
      selfDraw,
      gangKai: selfDraw && this.gangChain,
      gangBao: selfDraw && this.gangChain && this.gangBao,
      wildCount: this.wildCount(seat),
      flowerCount: this.flowers[seat]?.length ?? 0,
      discardedWilds: this.discardedWilds[seat] ?? 0,
      piaoCount: this.piaoCount[seat] ?? 0,
      melds: this.melds[seat] ?? [],
      concealed: this.hands[seat] ?? [],
      baseScore: this.settings.baseScore,
      cap: this.settings.cap,
      chengbao: this.settings.chengbao,
      claims: this.claims,
    });
    for (let i = 0; i < 4; i++) this.scores[i] = (this.scores[i] ?? 0) + (scored.payments[i] ?? 0);
    const how = selfDraw ? "自摸" : "大吊胡";
    const fanText = scored.fans.map((item) => item.name).join("·");
    const capText = scored.capped ? `（封顶${scored.fan}番）` : "";
    this.result = {
      kind: "win",
      winner: seat,
      selfDraw,
      fromSeat,
      hua: scored.hua,
      fan: scored.fan,
      fanRaw: scored.fanRaw,
      fans: scored.fans,
      special: scored.special,
      unit: scored.unit,
      payments: scored.payments,
      payers: scored.payers,
      capped: scored.capped,
    };
    this.history.push({
      round: this.round,
      kind: "win",
      text: `${this.names[seat]} ${how} ${fanText || "和牌"} ${scored.hua}花${scored.fan}番${capText}`,
      payments: scored.payments.slice(),
    });
    this.pushLog(
      `${this.names[seat]} ${how} ${fanText} ${scored.hua}花 ${scored.fan}番${capText}`,
    );
    this.pendingDealer = seat;
    this.phase = "end";
    this.pending = null;
    this.lastDiscard = null;
  }

  private rawSelfWin(seat: number): WinEval | null {
    if (!this.allowHu) return null;
    const ev = evaluateSelfDraw(
      this.hands[seat] ?? [],
      this.melds[seat]?.length ?? 0,
      this.wildKey,
      this.justDrawnId,
    );
    return ev.win ? ev : null;
  }

  private legalSelfWin(seat: number): WinEval | null {
    const ev = this.rawSelfWin(seat);
    if (!ev?.win) return null;
    if (this.piaoLock[seat] && !ev.baotou && !this.gangChain) return null;
    return ev;
  }

  private ronWin(seat: number, tile: Tile): WinEval | null {
    const ev = evaluateDadiaoRon(
      this.hands[seat] ?? [],
      this.melds[seat]?.length ?? 0,
      this.wildKey,
      tile,
    );
    if (!ev.win) return null;
    if (this.piaoLock[seat]) return null;
    return ev;
  }

  private wildCount(seat: number): number {
    return (this.hands[seat] ?? []).filter((tile) => tile.key === this.wildKey).length;
  }

  private turnLegal(seat: number): Legal {
    const hand = this.hands[seat] ?? [];
    const raw = this.rawSelfWin(seat);
    const hu = !!this.legalSelfWin(seat);
    const wilds = this.wildCount(seat);
    const counts = new Map<string, number>();
    for (const tile of hand) counts.set(tile.key, (counts.get(tile.key) ?? 0) + 1);
    const anGangs: string[] = [];
    const jiaGangs: string[] = [];
    if (this.allowHu) {
      for (const [key, n] of counts) {
        if (n >= 4 && key !== this.wildKey && !isFlowerKey(key)) anGangs.push(key);
      }
      for (const meld of this.melds[seat] ?? []) {
        if (meld.type === "peng" && (counts.get(meld.key) ?? 0) >= 1 && meld.key !== this.wildKey) {
          jiaGangs.push(meld.key);
        }
      }
    }
    return {
      hu,
      piao: !!raw?.win && wilds >= 2 && this.allowHu,
      discard: true,
      anGangs,
      jiaGangs,
      pass: false,
      peng: false,
      mingGang: false,
      chi: [],
    };
  }

  private claimLegal(seat: number, tile: Tile): Legal {
    const emptyChi: Legal = {
      hu: false,
      piao: false,
      discard: false,
      anGangs: [],
      jiaGangs: [],
      pass: true,
      peng: false,
      mingGang: false,
      chi: [],
    };
    if (tile.key === this.wildKey || tile.category === "flower") return emptyChi;
    const hand = this.hands[seat] ?? [];
    const same = hand.filter((item) => item.key === tile.key);
    const next = (this.pending?.seat ?? this.current);
    const isNext = seat === (next + 1) % 4;
    return {
      ...emptyChi,
      hu: !!this.ronWin(seat, tile),
      peng: same.length >= 2,
      mingGang: same.length >= 3,
      chi: isNext ? this.chiOptions(hand, tile) : [],
    };
  }

  private chiOptions(hand: readonly Tile[], discard: Tile): LegalChi[] {
    if (discard.category !== "suit" || discard.rank == null || discard.suit == null) return [];
    if (discard.key === this.wildKey) return [];
    const patterns = [
      [discard.rank - 2, discard.rank - 1],
      [discard.rank - 1, discard.rank + 1],
      [discard.rank + 1, discard.rank + 2],
    ].filter((pattern) => pattern.every((rank) => rank >= 1 && rank <= 9));
    const options: LegalChi[] = [];
    for (const pattern of patterns) {
      const keys = pattern.map((rank) => `${discard.suit}-${rank}`);
      if (keys.some((key) => key === this.wildKey)) continue;
      const used = new Set<number>();
      const ids: number[] = [];
      let ok = true;
      for (const key of keys) {
        const tile = hand.find((item) => item.key === key && !used.has(item.id));
        if (!tile) {
          ok = false;
          break;
        }
        used.add(tile.id);
        ids.push(tile.id);
      }
      if (!ok || ids.length !== 2) continue;
      const ranks = [...pattern, discard.rank].sort((a, b) => a - b);
      const numerals = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
      const suitChar = discard.suit === "wan" ? "万" : discard.suit === "tong" ? "筒" : "条";
      options.push({
        ids: [ids[0]!, ids[1]!],
        label: `${ranks.map((rank) => numerals[rank] ?? "").join("")}${suitChar}`,
      });
    }
    return options;
  }

  private takeChi(seat: number, ids: [number, number], discard: Tile): Tile[] {
    if (ids[0] === ids[1]) throw new Error("不能吃");
    const hand = this.hands[seat] ?? [];
    const tiles = ids.map((id) => {
      const tile = hand.find((item) => item.id === id);
      if (!tile) throw new Error("没有这张牌");
      return tile;
    });
    if (tiles.some((tile) => tile.key === this.wildKey || tile.category !== "suit")) {
      throw new Error("不能吃");
    }
    if (discard.category !== "suit" || discard.key === this.wildKey) throw new Error("不能吃");
    if (tiles.some((tile) => tile.suit !== discard.suit)) throw new Error("不能吃");
    const ranks = [...tiles.map((tile) => tile.rank ?? 0), discard.rank ?? 0].sort((a, b) => a - b);
    if (!(ranks[0]! + 1 === ranks[1] && ranks[1]! + 1 === ranks[2])) throw new Error("不能吃");
    return tiles as Tile[];
  }

  private assertTurn(seat: number): void {
    if (this.phase !== "turn" || this.current !== seat) throw new Error("还没轮到你");
  }

  private pushLog(text: string): void {
    this.log.push(text);
    if (this.log.length > 80) this.log.shift();
  }
}

export { buildDealWall, makeTile, mulberry32 };
