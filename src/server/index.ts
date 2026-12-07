import express from "express";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket, WebSocketServer } from "ws";
import { decide, perform, type GameAction } from "../game/bot.ts";
import { Engine, type EngineView, type Settings } from "../game/engine.ts";
import { mulberry32 } from "../game/tiles.ts";

const PORT = Number(process.env.PORT) || 8787;
const ROOM_TTL_MS = 6 * 60 * 60 * 1000;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

interface Seat {
  playerId: string;
  name: string;
  isBot: boolean;
  away: boolean;
  online: boolean;
  ws: WebSocket | null;
}

interface SocketMeta {
  code: string;
  seat: number;
}

function cleanName(raw: unknown, fallback: string): string {
  const text = String(raw ?? "")
    .replace(/[\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 8);
  return text || fallback;
}

function cleanId(raw: unknown): string {
  return String(raw ?? "")
    .replace(/[^\w-]/g, "")
    .slice(0, 80);
}

function parseSettings(raw: unknown): Settings {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  let base = Number(obj.baseScore ?? 1);
  if (!Number.isFinite(base)) base = 1;
  base = Math.max(1, Math.min(100000, Math.round(base)));
  const capRaw = obj.cap;
  let cap: number | null = null;
  if (capRaw === 3 || capRaw === 4 || capRaw === 5) cap = capRaw;
  else if (capRaw === "3" || capRaw === "4" || capRaw === "5") cap = Number(capRaw);
  const chengbao = obj.chengbao === false || obj.chengbao === "off" || obj.chengbao === 0 ? false : true;
  return { baseScore: base, cap, chengbao };
}

function parseAction(raw: unknown): GameAction | { kind: "next" } | { kind: "away"; on: boolean } | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const kind = obj.kind;
  if (kind === "hu" || kind === "piao" || kind === "pass" || kind === "peng" || kind === "minggang" || kind === "next") {
    return { kind };
  }
  if (kind === "away") return { kind: "away", on: !!obj.on };
  if (kind === "discard" && Number.isInteger(obj.tileId)) return { kind: "discard", tileId: Number(obj.tileId) };
  if (kind === "angang" && typeof obj.key === "string") return { kind: "angang", key: obj.key };
  if (kind === "jiagang" && typeof obj.key === "string") return { kind: "jiagang", key: obj.key };
  if (kind === "chi" && Array.isArray(obj.ids) && obj.ids.length === 2 && obj.ids.every((id) => Number.isInteger(id))) {
    return { kind: "chi", ids: [Number(obj.ids[0]), Number(obj.ids[1])] };
  }
  return null;
}

class Room {
  readonly code: string;
  readonly settings: Settings;
  readonly seats: (Seat | null)[] = [null, null, null, null];
  engine: Engine | null = null;
  lastActive = Date.now();
  deadline: number | null = null;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private seed = (Date.now() ^ (Math.random() * 0x7fffffff)) >>> 0;

  constructor(code: string, settings: Settings) {
    this.code = code;
    this.settings = settings;
  }

  seatOf(playerId: string): number {
    return this.seats.findIndex((seat) => seat?.playerId === playerId);
  }

  addHuman(ws: WebSocket, playerId: string, nickname: string): number {
    const existing = this.seatOf(playerId);
    if (existing >= 0) {
      const seat = this.seats[existing]!;
      seat.ws = ws;
      seat.online = true;
      seat.away = false;
      if (nickname) seat.name = nickname;
      if (this.engine) this.engine.names[existing] = seat.name;
      this.touch();
      return existing;
    }
    if (this.engine) throw new Error("房间已满，这局已经开始");
    const empty = this.seats.findIndex((seat) => seat == null);
    if (empty < 0) throw new Error("房间已满");
    this.seats[empty] = {
      playerId,
      name: cleanName(nickname, `玩家${empty + 1}`),
      isBot: false,
      away: false,
      online: true,
      ws,
    };
    this.touch();
    this.maybeStart();
    return empty;
  }

  addBot(): void {
    if (this.engine) throw new Error("牌局已经开始");
    const empty = this.seats.findIndex((seat) => seat == null);
    if (empty < 0) throw new Error("四个座位都有人了");
    const names = ["阿越", "阿桥", "阿柯", "兰亭"];
    const used = new Set(this.seats.map((seat) => seat?.name));
    const name = names.find((item) => !used.has(item)) ?? `机器人${empty + 1}`;
    this.seats[empty] = {
      playerId: `bot-${this.code}-${empty}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      isBot: true,
      away: false,
      online: true,
      ws: null,
    };
    this.touch();
    this.maybeStart();
  }

  setAway(seat: number, on: boolean): void {
    const player = this.seats[seat];
    if (!player || player.isBot) return;
    player.away = on;
    this.touch();
  }

  detach(ws: WebSocket): void {
    for (const seat of this.seats) {
      if (seat?.ws === ws) {
        seat.ws = null;
        seat.online = false;
      }
    }
    this.touch();
  }

  act(seat: number, action: GameAction | { kind: "next" }): void {
    if (!this.engine) throw new Error("还没开局");
    this.touch();
    if (action.kind === "next") {
      if (this.engine.phase !== "end") return;
      this.engine.nextRound();
      return;
    }
    perform(this.engine, seat, action);
  }

  viewFor(seat: number): Record<string, unknown> {
    if (!this.engine) {
      return {
        mode: "lobby",
        code: this.code,
        you: seat,
        youId: this.seats[seat]?.playerId ?? "",
        settings: this.settings,
        deadline: null,
        seats: this.seats.map((item) =>
          item
            ? { name: item.name, isBot: item.isBot, online: item.online, away: item.away, empty: false }
            : { name: "", isBot: false, online: false, away: false, empty: true },
        ),
      };
    }
    const view: EngineView = this.engine.view(seat);
    return {
      ...view,
      code: this.code,
      youId: this.seats[seat]?.playerId ?? "",
      deadline: this.deadline,
      seats: view.seats.map((item, index) => {
        const live = this.seats[index];
        return {
          ...item,
          online: live?.online ?? false,
          isBot: live?.isBot ?? false,
          away: live?.away ?? false,
        };
      }),
    };
  }

  broadcast(): void {
    this.schedule();
    for (let seat = 0; seat < 4; seat++) {
      const player = this.seats[seat];
      if (!player?.ws || player.ws.readyState !== WebSocket.OPEN) continue;
      player.ws.send(JSON.stringify({ type: "state", state: this.viewFor(seat) }));
    }
  }

  private maybeStart(): void {
    if (this.engine) return;
    if (this.seats.some((seat) => seat == null)) return;
    this.engine = new Engine({
      names: this.seats.map((seat, index) => seat?.name ?? `玩家${index + 1}`),
      settings: this.settings,
      rng: mulberry32(this.seed),
    });
  }

  private touch(): void {
    this.lastActive = Date.now();
  }

  private clearTimers(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
    this.deadline = null;
  }

  private schedule(): void {
    this.clearTimers();
    const engine = this.engine;
    if (!engine) return;
    const humansOnline = this.seats.some((seat) => seat && !seat.isBot && seat.online && !seat.away);

    if (engine.phase === "end") {
      const wait = humansOnline ? 18000 : 900;
      this.deadline = Date.now() + wait;
      this.timers.push(
        setTimeout(() => {
          if (this.engine?.phase === "end") {
            try {
              this.engine.nextRound();
            } catch {
              /* already moved on */
            }
            this.broadcast();
          }
        }, wait),
      );
      return;
    }

    if (engine.phase === "turn") {
      const seat = engine.current;
      const player = this.seats[seat];
      if (!player) return;
      if (player.isBot || player.away || !player.online) {
        const delay = player.isBot ? 480 : 700;
        this.deadline = Date.now() + delay;
        this.timers.push(
          setTimeout(() => this.auto(seat, player.isBot ? "bot" : "timeout", "turn"), delay),
        );
      } else {
        const wait = 22000;
        this.deadline = Date.now() + wait;
        this.timers.push(setTimeout(() => this.auto(seat, "timeout", "turn"), wait));
      }
      return;
    }

    const waiting = engine.waitingSeats();
    let waitForHuman = false;
    for (const seat of waiting) {
      const player = this.seats[seat];
      if (!player) continue;
      if (player.isBot || player.away || !player.online) {
        const delay = player.isBot ? 360 : 500;
        this.timers.push(
          setTimeout(() => this.auto(seat, player.isBot ? "bot" : "timeout", "claim"), delay),
        );
      } else {
        waitForHuman = true;
      }
    }
    if (waitForHuman) {
      const wait = 12000;
      this.deadline = Date.now() + wait;
      this.timers.push(
        setTimeout(() => {
          const pending = [...(this.engine?.waitingSeats() ?? [])];
          for (const seat of pending) {
            if (this.engine?.phase !== "claim") break;
            const player = this.seats[seat];
            if (player && !player.isBot && player.online && !player.away) this.auto(seat, "timeout", "claim");
          }
        }, wait),
      );
    }
  }

  private auto(seat: number, style: "bot" | "timeout", expected: "turn" | "claim"): void {
    const engine = this.engine;
    if (!engine || engine.phase !== expected) return;
    if (expected === "turn" && engine.current !== seat) return;
    if (expected === "claim" && !engine.waitingSeats().includes(seat)) return;
    const action = decide(engine, seat, style);
    if (!action) return;
    try {
      perform(engine, seat, action);
    } catch {
      return;
    }
    this.broadcast();
  }
}

const rooms = new Map<string, Room>();
const sockets = new WeakMap<WebSocket, SocketMeta>();

function allocCode(): string {
  for (let attempt = 0; attempt < 20; attempt++) {
    let code = "";
    for (let i = 0; i < 4; i++) code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    if (!rooms.has(code)) return code;
  }
  throw new Error("房间太挤了，请再试一次");
}

function send(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
}

function attach(ws: WebSocket, room: Room, seat: number): void {
  sockets.set(ws, { code: room.code, seat });
  room.broadcast();
}

function handleMessage(ws: WebSocket, raw: unknown): void {
  if (!raw || typeof raw !== "object") return;
  const msg = raw as Record<string, unknown>;
  const meta = sockets.get(ws);

  if (msg.type === "create") {
    const room = new Room(allocCode(), parseSettings(msg.settings));
    rooms.set(room.code, room);
    const playerId = cleanId(msg.playerId) || `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const seat = room.addHuman(ws, playerId, cleanName(msg.nickname, "房主"));
    attach(ws, room, seat);
    return;
  }

  if (msg.type === "join") {
    const code = String(msg.code ?? "")
      .trim()
      .toUpperCase();
    const room = rooms.get(code);
    if (!room) throw new Error("没有这个房间");
    const playerId = cleanId(msg.playerId);
    if (!playerId) throw new Error("缺少玩家标识，请刷新页面");
    const seat = room.addHuman(ws, playerId, cleanName(msg.nickname, "玩家"));
    attach(ws, room, seat);
    return;
  }

  if (!meta) throw new Error("请先进入房间");
  const room = rooms.get(meta.code);
  if (!room) throw new Error("房间已结束");
  if (room.seats[meta.seat]?.ws && room.seats[meta.seat]?.ws !== ws) {
    send(ws, { type: "replaced" });
    return;
  }

  if (msg.type === "addBot") {
    room.addBot();
    room.broadcast();
    return;
  }
  if (msg.type === "away") {
    room.setAway(meta.seat, !!msg.on);
    room.broadcast();
    return;
  }
  if (msg.type === "action") {
    const action = parseAction(msg.action);
    if (!action || action.kind === "away") throw new Error("无法识别的操作");
    room.act(meta.seat, action);
    room.broadcast();
    return;
  }
  throw new Error("无法识别的消息");
}

const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, "../../public");
app.use((req, res, next) => {
  if (req.path === "/" || req.path.endsWith(".js") || req.path.endsWith(".css") || req.path.endsWith(".html")) {
    res.setHeader("Cache-Control", "no-cache");
  }
  next();
});
app.use(express.static(publicDir));
app.get("/health", (_req, res) => {
  res.json({ ok: true, rooms: rooms.size });
});

const server = createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });

wss.on("connection", (ws) => {
  ws.on("message", (buf) => {
    const text = Buffer.isBuffer(buf)
      ? buf.toString("utf8")
      : Array.isArray(buf)
        ? Buffer.concat(buf).toString("utf8")
        : Buffer.from(buf).toString("utf8");
    if (text.length > 16000) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      send(ws, { type: "error", message: "消息格式不对" });
      return;
    }
    try {
      handleMessage(ws, parsed);
    } catch (error) {
      const message = error instanceof Error ? error.message : "操作失败";
      send(ws, { type: "error", message });
    }
  });
  ws.on("close", () => {
    const meta = sockets.get(ws);
    if (!meta) return;
    rooms.get(meta.code)?.detach(ws);
    rooms.get(meta.code)?.broadcast();
  });
});

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    const occupied = room.seats.some((seat) => seat?.ws && seat.ws.readyState === WebSocket.OPEN);
    if (!occupied && now - room.lastActive > ROOM_TTL_MS) rooms.delete(code);
  }
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) client.ping();
  }
}, 30_000).unref();

// Bind every interface so Render (and other proxies) can reach the process.
// The browser opens /ws on this same host: wss when the page is https.
server.listen(PORT, "0.0.0.0", () => {
  console.log(`绍兴硬爆头麻将 http://0.0.0.0:${PORT}`);
});
