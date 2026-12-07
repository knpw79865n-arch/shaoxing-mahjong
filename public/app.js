const $ = (id) => document.getElementById(id);
const app = $("app");
const RANK = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
const SUIT = { wan: "万", tong: "筒", tiao: "条" };
const WIND = { east: "东", south: "南", west: "西", north: "北" };
const FLOWER = {
  zhong: "中", fa: "发", bai: "白", chun: "春", xia: "夏", qiu: "秋",
  dong: "冬", mei: "梅", lan: "兰", zhu: "竹", ju: "菊",
};
const MELD = { chi: "吃", peng: "碰", minggang: "明杠", angang: "暗杠", jiagang: "补杠" };

let ws = null;
let view = null;
let sheet = null;
let selected = null;
let joinOpen = false;
let cap = 4;
let chengbao = true;
let baseScore = 1;
let replaced = false;
const pending = [];

function pid() {
  let id = localStorage.getItem("sxmj-pid");
  if (!id) {
    id = (crypto.randomUUID && crypto.randomUUID()) || `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem("sxmj-pid", id);
  }
  return id;
}
function nickname() {
  return localStorage.getItem("sxmj-name") || "";
}
function setName(name) {
  localStorage.setItem("sxmj-name", name.slice(0, 8));
}

const params = new URLSearchParams(location.search);
let roomCode = (params.get("room") || sessionStorage.getItem("sxmj-room") || "").toUpperCase();

function esc(text) {
  return String(text ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[ch]);
}
function labelOf(key) {
  if (!key) return "";
  if (key.startsWith("flower-")) return FLOWER[key.slice(7)] || key;
  if (key.startsWith("wind-")) return WIND[key.slice(5)] || key;
  const [suit, rank] = key.split("-");
  return `${RANK[Number(rank)] || rank}${SUIT[suit] || ""}`;
}
function toast(text) {
  const el = $("toast");
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("show"), 2200);
}
function capText(value) {
  return value == null ? "不封顶" : `${value}番`;
}
function rel(seat, you) {
  return ["本家", "下家", "对家", "上家"][(seat - you + 4) % 4];
}
function scoreText(n) {
  const value = Number(n) || 0;
  return value > 0 ? `+${value}` : String(value);
}

function connect() {
  if (replaced) return;
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => {
    if (roomCode) {
      ws.send(JSON.stringify({ type: "join", code: roomCode, playerId: pid(), nickname: nickname() || "玩家" }));
    }
    while (pending.length) ws.send(JSON.stringify(pending.shift()));
  };
  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === "replaced") {
      replaced = true;
      toast("这个座位在另一个页面打开了");
      return;
    }
    if (msg.type === "error") {
      toast(msg.message || "出错了");
      if ((msg.message || "").includes("没有这个房间")) {
        roomCode = "";
        sessionStorage.removeItem("sxmj-room");
        history.replaceState(null, "", location.pathname);
        view = null;
        render();
      }
      return;
    }
    if (msg.type === "state") {
      view = msg.state;
      if (view.youId) localStorage.setItem("sxmj-pid", view.youId);
      if (view.code) {
        roomCode = view.code;
        sessionStorage.setItem("sxmj-room", view.code);
        const url = `${location.pathname}?room=${view.code}`;
        if (location.search !== `?room=${view.code}`) history.replaceState(null, "", url);
      }
      if (view.mode === "game") {
        const hand = view.seats[view.you]?.hand || [];
        if (!hand.some((tile) => tile.id === selected)) selected = null;
      }
      render();
    }
  };
  ws.onclose = () => {
    if (replaced) return;
    setTimeout(connect, 800);
  };
}
function send(obj) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
  else {
    pending.push(obj);
    connect();
  }
}
function sendAction(action) {
  send({ type: "action", action });
}

function tileHTML(tile, extra = "") {
  if (!tile) return "";
  const wild = view && tile.key === view.wildKey;
  const kind = tile.category === "suit" ? `suit ${tile.key.split("-")[0]}` : tile.category === "flower" ? `flower ${tile.key.slice(7)}` : "wind";
  const text = tile.label || labelOf(tile.key);
  const face = text.length <= 1
    ? `<em>${esc(text)}</em>`
    : `<em>${esc(text[0])}</em><small>${esc(text.slice(1))}</small>`;
  const on = extra.includes("pick") && tile.id === selected ? "on" : "";
  return `<button type="button" class="tile ${kind} ${wild ? "is-wild" : ""} ${extra} ${on}" data-tile="${tile.id}">${face}</button>`;
}
function staticTile(tile, extra = "") {
  return tileHTML(tile, extra).replace("<button", "<span").replace("</button>", "</span>");
}

function render() {
  if (!view && roomCode) {
    app.innerHTML = `<div class="home"><div class="brand"><div class="seal">越</div><h1>绍兴硬爆头</h1><p>正在进入房间 ${esc(roomCode)}</p></div></div>`;
    return;
  }
  if (!view) return renderHome();
  if (view.mode === "lobby") return renderLobby();
  renderGame();
}

function renderHome() {
  app.innerHTML = `
    <div class="home">
      <div class="brand"><div class="seal">硬爆</div><h1>绍兴硬爆头</h1><p>四人同桌 · 打开链接即玩</p></div>
      <div class="card">
        <label>昵称</label>
        <input id="nick" maxlength="8" placeholder="怎么称呼你" value="${esc(nickname())}">
        <label>底分</label>
        <input id="base" type="number" min="1" max="100000" value="${baseScore}">
        <label>番数封顶</label>
        <div class="seg" id="caps">
          ${[3, 4, 5, 0].map((n) => `<button type="button" data-cap="${n}" class="${(n === 0 ? cap == null : cap === n) ? "on" : ""}">${n === 0 ? "不封顶" : n + "番"}</button>`).join("")}
        </div>
        <div class="toggle"><span>承包（吃碰同一家三次）</span><button type="button" id="bao" class="switch ${chengbao ? "on" : ""}" aria-pressed="${chengbao}"><i></i></button></div>
        <div class="row"><button class="primary" id="create" type="button">创建房间</button></div>
        <div class="row"><button class="ghost" id="show-join" type="button">加入房间</button></div>
        <div id="join-box" style="display:${joinOpen ? "block" : "none"}">
          <label>房间号</label>
          <input id="code" maxlength="4" placeholder="四位房间号" autocapitalize="characters">
          <div class="row"><button class="gold" id="join" type="button">进入</button></div>
        </div>
        <p class="hint">把链接发给三位朋友。人齐自动开局，刷新或断线后还会坐回原位。只能自摸，有财神必须爆头；大吊除外可以胡别人打出的牌。</p>
      </div>
    </div>`;
}

function renderLobby() {
  const seats = view.seats.map((seat, i) => {
    if (seat.empty) return `<div class="seat"><b>空位</b><span>等待加入</span></div>`;
    return `<div class="seat filled"><b>${esc(seat.name)}</b><span>${i === view.you ? "你" : seat.isBot ? "机器人" : seat.online ? "已就座" : "离线"}</span></div>`;
  }).join("");
  const url = `${location.origin}${location.pathname}?room=${view.code}`;
  app.innerHTML = `
    <div class="lobby">
      <div class="brand"><div class="seal">邀</div><h1>等齐四个人</h1><p>底分 ${view.settings.baseScore} · ${capText(view.settings.cap)} · ${view.settings.chengbao ? "承包" : "无承包"}</p></div>
      <div class="card">
        <div class="code">${esc(view.code)}</div>
        <p class="hint" style="text-align:center">把房间号或链接发给朋友</p>
        <div class="linkbox" id="link">${esc(url)}</div>
        <div class="row">
          <button class="gold" id="copy" type="button">复制链接</button>
          <button class="ghost" id="add-bot" type="button">添加机器人</button>
        </div>
        <div class="seats">${seats}</div>
        <p class="hint">坐满四人就开牌。机器人会自己吃碰杠，用来试规则。</p>
      </div>
    </div>`;
}

function rival(seat) {
  const s = view.seats[seat];
  const flags = [
    seat === view.dealer ? `<i class="tag">庄</i>` : "",
    !s.isBot && !s.online ? `<i class="tag dim">离线</i>` : "",
    s.away ? `<i class="tag dim">托管</i>` : "",
    s.piaoCount ? `<i class="tag gold">飘${s.piaoCount}</i>` : "",
  ].join("");
  return `<section class="rival">
    <header><b>${esc(s.name)}</b>${flags}<em>${s.handCount}</em></header>
    <div class="rowlets">
      <div class="backs">${"<i></i>".repeat(Math.min(5, s.handCount))}</div>
      ${s.flowers.map((tile) => staticTile(tile, "tiny")).join("")}
    </div>
    <div class="melds">${s.melds.map((meld) => meldHTML(meld, true)).join("")}</div>
  </section>`;
}

function meldHTML(meld, tiny) {
  const from = meld.fromSeat == null ? "" : rel(meld.fromSeat, view.you);
  return `<div class="meld">${from ? `<i>${MELD[meld.type] || ""}${from === "本家" ? "" : from}</i>` : ""}
    ${meld.tiles.map((tile) => staticTile(tile, tiny ? "sm" : "tiny")).join("")}</div>`;
}

function renderGame() {
  const you = view.you;
  const me = view.seats[you];
  const hand = me.hand || [];
  const pendingFlowers = hand.filter((tile) => tile.category === "flower");
  const wilds = hand.filter((tile) => tile.key === view.wildKey);
  const rest = hand.filter((tile) => tile.key !== view.wildKey && tile.category !== "flower");
  const legal = view.legal || {};
  const buttons = [];
  if (legal.hu) buttons.push(`<button class="danger" data-act="hu" type="button">胡</button>`);
  if (legal.piao) buttons.push(`<button class="gold" data-act="piao" type="button">飘财</button>`);
  if (legal.peng) buttons.push(`<button class="primary" data-act="peng" type="button">碰</button>`);
  if (legal.mingGang) buttons.push(`<button class="primary" data-act="minggang" type="button">杠</button>`);
  (legal.chi || []).forEach((opt, index) => {
    buttons.push(`<button class="primary" data-act="chi" data-i="${index}" type="button">吃 ${esc(opt.label)}</button>`);
  });
  (legal.anGangs || []).forEach((key) => {
    buttons.push(`<button class="ghost" data-act="angang" data-key="${esc(key)}" type="button">暗杠 ${esc(labelOf(key))}</button>`);
  });
  (legal.jiaGangs || []).forEach((key) => {
    buttons.push(`<button class="ghost" data-act="jiagang" data-key="${esc(key)}" type="button">补杠 ${esc(labelOf(key))}</button>`);
  });
  if (legal.pass && (legal.hu || legal.peng || legal.mingGang || (legal.chi || []).length)) {
    buttons.push(`<button class="ghost" data-act="pass" type="button">过</button>`);
  }
  const rivals = [(you + 3) % 4, (you + 2) % 4, (you + 1) % 4];
  const last = view.lastDiscard;
  const discards = [0, 1, 2, 3].map((seat) => {
    const pile = view.seats[seat].discards.slice(-12).map((tile) => staticTile(tile, "sm")).join("");
    return `<div><strong>${esc(rel(seat, you))} · ${esc(view.seats[seat].name)}</strong><div class="pile">${pile}</div></div>`;
  }).join("");
  const relations = (view.relations || []).filter((item) => item.count > 0).map((item) => {
    const hot = item.count >= 3 ? "承包" : `${item.count}次`;
    return `${esc(view.seats[item.claimer].name)}吃碰${esc(view.seats[item.source].name)} ${hot}`;
  }).join(" · ");
  const showClock = view.current === you || buttons.length > 0;
  const clock = showClock && view.deadline ? Math.max(0, Math.ceil((view.deadline - Date.now()) / 1000)) : "";
  const turn = view.phase === "end"
    ? "本局结束"
    : view.phase === "claim"
      ? (buttons.length ? "请选择吃碰杠胡" : "等待别人表态")
      : view.current === you ? "轮到你出牌" : `等待${view.seats[view.current].name}`;

  app.innerHTML = `
    <div class="game">
      <div class="topbar">
        <b>第${view.round}局</b>
        <span class="hint">底${view.settings.baseScore} · ${capText(view.settings.cap)} · ${view.settings.chengbao ? "承包" : "无承包"}</span>
        <span>
          <button class="ghost" data-act="sheet" data-sheet="rules" type="button">规则</button>
          <button class="ghost" data-act="sheet" data-sheet="scores" type="button">计分</button>
          <button class="ghost" data-act="away" type="button">${me.away ? "取消托管" : "托管"}</button>
        </span>
      </div>
      <div class="scores">
        ${view.seats.map((seat, i) => `<div class="pill ${i === you ? "me" : ""}">${i === view.dealer ? "庄 " : ""}${esc(seat.name)} <em class="${seat.score < 0 ? "neg" : "pos"}">${scoreText(seat.score)}</em></div>`).join("")}
      </div>
      <div class="rivals">${rivals.map((seat) => rival(seat)).join("")}</div>
      <div class="felt">
        <div class="cai">
          <div><small>翻牌</small>${staticTile(view.indicator, "sm")}</div>
          <div><small>财神</small><span class="tile is-wild sm"><em>${esc(view.wildLabel[0] || "")}</em>${view.wildLabel.length > 1 ? `<small>${esc(view.wildLabel.slice(1))}</small>` : ""}</span></div>
          <div class="wallno">余 ${view.wallLeft} 张<br>骰子 ${view.dice[0]} · ${view.dice[1]}</div>
        </div>
        <div class="center">
          ${last ? `<div class="last"><span>${esc(view.seats[last.seat].name)} 打出</span>${staticTile(last.tile, "big")}</div>` : `<div class="last"><span>${esc(turn)}</span></div>`}
          <div class="discards">${discards}</div>
        </div>
      </div>
      <div class="dock">
        <div class="me-head">
          <b>${esc(me.name)}</b>
          ${you === view.dealer ? `<i class="tag">庄</i>` : ""}
          ${me.piaoLock ? `<i class="tag gold">须爆头或杠开</i>` : ""}
          <span class="clock" ${clock ? "data-clock=\"1\"" : ""}>${clock ? `${clock}秒` : ""}</span>
        </div>
        <div class="me-meta">
          <div class="flowers">${[...me.flowers, ...pendingFlowers].map((tile) => staticTile(tile, "tiny")).join("")}</div>
          <div class="melds">${me.melds.map((meld) => meldHTML(meld, false)).join("")}</div>
        </div>
        <div class="handline">
          <div class="wildtray"><span class="cap">财神</span>${wilds.map((tile) => tileHTML(tile, "pick")).join("") || `<span class="hint">无</span>`}</div>
          <div class="hand">${rest.map((tile) => tileHTML(tile, "pick")).join("")}</div>
        </div>
        <div class="actions">${buttons.join("") || `<span class="hint">${legal.discard ? "点一张牌，再点一次打出" : esc(turn)}</span>`}</div>
        <div class="logline">${esc((view.log || []).slice(-1)[0] || "")}${relations ? " · " + esc(relations) : ""}</div>
      </div>
      ${sheetHTML()}
      ${resultHTML()}
    </div>`;
}

function resultHTML() {
  if (!view.result || sheet) return "";
  const result = view.result;
  if (result.kind === "draw") {
    return `<div class="sheet"><article>
      <h2>黄庄</h2>
      <p>牌墙摸完，本局不计分，庄家连庄。</p>
      <div class="row"><button class="gold" data-act="next" type="button">下一局</button></div>
    </article></div>`;
  }
  const winner = view.seats[result.winner];
  const pays = result.payers.map((payer) => {
    const name = view.seats[payer.seat].name;
    return `<div class="pay"><span>${esc(name)} ${esc(payer.reason || "")}</span><b class="neg">-${payer.amount}</b></div>`;
  }).join("");
  return `<div class="sheet"><article>
    <h2>${esc(winner.name)} ${result.selfDraw ? "自摸" : "大吊胡"}</h2>
    <p>${result.fans.map((item) => `${esc(item.name)} ${item.value}`).join(" · ")}</p>
    <p>${result.hua} 花 × ${result.fan} 番 × 底分 ${view.settings.baseScore} = 每家基础 ${result.unit}${result.capped ? `（未封顶 ${result.fanRaw} 番）` : ""}</p>
    ${pays}
    <div class="pay"><span>合计</span><b class="pos">+${result.payments[result.winner]}</b></div>
    <div class="row"><button class="gold" data-act="next" type="button">下一局</button></div>
  </article></div>`;
}

function sheetHTML() {
  if (sheet === "rules") {
    return `<div class="sheet"><article>
      <h2>怎么胡</h2>
      <ul>
        <li>只许自摸。别人打出的牌，只有大吊（手里只剩一张，且不是财神）可以胡。</li>
        <li>财神不能吃、碰、杠。没财神可以平胡；有财神只能爆头：财神做将，其余面子自己成牌。</li>
        <li>已经听成「一张财神 + 四个面子」时，摸到什么都能胡。两张财神已经当将、四个面子也齐了，可以胡，也可以打出一张财神飘财。</li>
        <li>飘过之后，这一局只能爆头或杠开。</li>
        <li>花牌是中、发、白和春夏秋冬梅兰竹菊，摸到就亮出，从牌墙尾部补。庄家起手就补，闲家轮到自己再补。</li>
      </ul>
      <h2>怎么算</h2>
      <ul>
        <li>赢家底花 5。财神、花牌、打出的财神各 1 花。风刻 1。序数明杠 1、暗杠 2；风牌明杠 2、暗杠 3。</li>
        <li>无财、无花牌、也没打出财神：固定 40 花 3 番，杠开、大吊等再叠加。</li>
        <li>番可以叠：无财自摸、爆头、杠开、大吊、飘财 1，双飘 2，三飘 3，四财神齐 +1，杠爆 +1。连续杠只算一次杠开。然后按房间封顶。</li>
        <li>每家付 花 × 番 × 底分。承包打开时，吃碰明杠同一家满三次：被吃的人在赢家胡牌时付 3 倍，反过来付 6 倍，双向付 9 倍。</li>
      </ul>
      <button class="ghost" data-act="close" type="button">知道了</button>
    </article></div>`;
  }
  if (sheet === "scores") {
    const rows = (view.history || []).map((item) => `<div class="pay"><span>第${item.round}局 ${esc(item.text)}</span></div>`).join("") || "<p>还没有打完的牌局。</p>";
    return `<div class="sheet"><article><h2>房间计分</h2>${view.seats.map((seat) => `<div class="pay"><span>${esc(seat.name)}</span><b>${scoreText(seat.score)}</b></div>`).join("")}<h2>各局</h2>${rows}<button class="ghost" data-act="close" type="button">关闭</button></article></div>`;
  }
  return "";
}

app.addEventListener("click", async (event) => {
  const el = event.target.closest("button, [data-act], [data-tile]");
  if (!el) return;
  if (el.id === "bao" || el.dataset.cap != null || el.id === "show-join") {
    const nick = $("nick");
    const base = $("base");
    if (nick) setName(nick.value.trim());
    if (base) baseScore = Math.max(1, Math.round(Number(base.value) || 1));
  }
  if (el.id === "bao") {
    chengbao = !chengbao;
    render();
    return;
  }
  if (el.dataset.cap != null) {
    cap = Number(el.dataset.cap) === 0 ? null : Number(el.dataset.cap);
    render();
    return;
  }
  if (el.id === "show-join") {
    joinOpen = !joinOpen;
    render();
    return;
  }
  if (el.id === "create") {
    const name = $("nick").value.trim() || "房主";
    setName(name);
    baseScore = Math.max(1, Math.round(Number($("base").value) || 1));
    roomCode = "";
    sessionStorage.removeItem("sxmj-room");
    send({ type: "create", nickname: name, playerId: pid(), settings: { baseScore, cap, chengbao } });
    return;
  }
  if (el.id === "join") {
    const name = ($("nick") && $("nick").value.trim()) || nickname() || "玩家";
    setName(name);
    const code = ($("code").value || "").trim().toUpperCase();
    if (code.length < 4) return toast("请输入四位房间号");
    roomCode = code;
    send({ type: "join", code, nickname: name, playerId: pid() });
    return;
  }
  if (el.id === "copy") {
    const link = $("link")?.textContent || "";
    try {
      await navigator.clipboard.writeText(link);
      toast("链接已复制");
    } catch {
      toast(link);
      toast("请长按链接复制");
    }
    return;
  }
  if (el.id === "add-bot") {
    send({ type: "addBot" });
    return;
  }
  const act = el.dataset.act;
  if (act === "sheet") {
    sheet = el.dataset.sheet;
    render();
    return;
  }
  if (act === "close") {
    sheet = null;
    render();
    return;
  }
  if (act === "away") {
    send({ type: "away", on: !view.seats[view.you].away });
    return;
  }
  if (act === "hu" || act === "piao" || act === "pass" || act === "peng" || act === "minggang" || act === "next") {
    sendAction({ kind: act === "next" ? "next" : act });
    return;
  }
  if (act === "chi") {
    const opt = view.legal.chi[Number(el.dataset.i)];
    if (opt) sendAction({ kind: "chi", ids: opt.ids });
    return;
  }
  if (act === "angang" || act === "jiagang") {
    sendAction({ kind: act, key: el.dataset.key });
    return;
  }
  if (el.dataset.tile && el.classList.contains("pick") && view?.mode === "game" && view.legal?.discard && view.current === view.you) {
    const id = Number(el.dataset.tile);
    if (selected === id) {
      selected = null;
      sendAction({ kind: "discard", tileId: id });
    } else {
      selected = id;
      render();
    }
  }
});

setInterval(() => {
  const el = document.querySelector("[data-clock]");
  if (!el || !view?.deadline) return;
  const sec = Math.max(0, Math.ceil((view.deadline - Date.now()) / 1000));
  el.textContent = sec ? `${sec}秒` : "";
}, 250);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && (!ws || ws.readyState > 1)) connect();
});

connect();
render();
