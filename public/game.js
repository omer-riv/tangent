// Tangent: travel anywhere, Claude referees, everyone's map at the end.
// The page draws the game; the Worker (worker/index.ts) asks Claude and keeps the shared store.
import { GAMES, tid } from "./shared.js";

const heatColor = (h, a = 1) => `hsl(${Math.round(222 - 214 * h / 100)} ${70 + h * 0.15}% ${52 - h * 0.04}% / ${a})`;

let GAME = GAMES[0];
const DIST_WARMTH = [100, 84, 64, 46, 30, 18, 8];
const warmthOf = d => DIST_WARMTH[Math.max(0, Math.min(6, d == null ? 4 : d))];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const COLOR_EMOJI = { green: "🟩", yellow: "🟨", grey: "⬛" };

const newPid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const fresh = (GAME = GAMES[0]) => ({ pid: newPid(),
  steps: [], cur: GAME.startId, focus: GAME.startId,
  names: { [GAME.startId]: GAME.start, [GAME.targetId]: GAME.target },
  dist: { [GAME.targetId]: 0 },
  pending: null, flying: false, reject: null, typed: "",
  done: false, won: false, gaveUp: false, revealed: false, view: "follow",
  nodes: new Map(), shownFocus: null, crowd: null, ref: null, refLoading: false, saved: false,
});
const S = { d: GAMES.map(x => fresh(x)), g: 0, min: false, started: false };
const st = () => S.d[S.g];
const RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
const dur = ms => RM ? 0 : ms;
const $ = id => document.getElementById(id);
const app = $("app");
const isPhone = () => app.clientWidth < 760;
const pad2 = n => String(n).padStart(2, "0");
const nameOf = id => st().names[id] || id;


// ---------- The server: Claude's verdicts and the shared store ----------
// Claude's prompts and the store live in the Worker (worker/index.ts), so the page only
// says where it is and where it wants to go. A player is an anonymous id kept on the device.
const CAP = { uid: playerId(), noAi: false };
function playerId() {
  const make = () => "p_" + (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "") : newPid() + newPid());
  try {
    let id = localStorage.getItem("tangent:player");
    if (!id) { id = make(); localStorage.setItem("tangent:player", id); }
    return id;
  } catch (_) { return make(); }
}

async function api(path, body) {
  let r;
  try {
    r = await fetch("/api/" + path, body === undefined ? {} :
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch (_) { throw { code: "offline" }; }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw { code: (d && d.code) || (r.status === 429 ? "rate_limited" : "server") };
  return d;
}

// Ask whether a hop holds. The answer carries both stops' distances to the target, so the
// colors are the same for everyone who makes that hop in this puzzle.
const judge = (fromId, typed) => api("judge", { game: GAME.id, from: fromId, fromName: nameOf(fromId), typed });

async function loadStartDist() {
  const s = st(), game = GAME;
  if (s.dist[game.startId] != null) return;
  try {
    const d = await api(`distance?game=${encodeURIComponent(game.id)}&id=${encodeURIComponent(game.startId)}`);
    if (Number.isFinite(d && d.distance) && s.dist[game.startId] == null) { s.dist[game.startId] = d.distance; render(); }
  } catch (_) {}
}

function errCopy(e) {
  switch (e && e.code) {
    case "rate_limited": return "Claude needs a short break. Try again in a minute.";
    case "no_ai": CAP.noAi = true; return "Claude isn't available right now, so only links other players already found will work.";
    case "offline": return "Couldn't reach the server. Check your connection and try again.";
    case "refused": case "invalid_json": return "Couldn't judge that one. Try naming it a little differently.";
    default: return "Something went wrong checking that link. Try again.";
  }
}

// ---------- Moves ----------
async function submitHop(raw) {
  const s = st();
  const typed = String(raw || "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!typed || s.pending || s.flying || s.done) return;
  const from = s.cur;
  s.typed = typed; s.reject = null; s.pending = { from, typed };
  render();
  let res;
  try { res = await judge(from, typed); }
  catch (e) { E.burst("ghost", 0x8e8aae, 20); s.pending = null; s.reject = { typed, reason: errCopy(e), error: true }; render(); return; }
  if (!res.ok) { E.burst("ghost", 0x8e8aae, 26); s.pending = null; s.reject = { typed, reason: res.reason }; render(); return; }
  const isTarget = res.to === GAME.targetId;
  const name = isTarget ? GAME.target : res.name;
  if (s.dist[from] == null) s.dist[from] = res.fromDistance ?? null;
  if (s.dist[res.to] == null) s.dist[res.to] = res.distance ?? null;
  if (!s.names[res.to]) s.names[res.to] = name;
  const fd = s.dist[from] ?? 5, td = s.dist[res.to] ?? fd;
  const color = td < fd ? "green" : td === fd ? "yellow" : "grey";
  s.steps.push({ from, to: res.to, fact: res.fact, color, cached: !!res.cached });
  s.pending = null; s.typed = ""; s.cur = res.to; s.flying = true;
  const box = $("next"); if (box) box.value = "";
  const win = isTarget, end = win || s.steps.length >= GAME.max;
  render();
  E.aim(res.to);
  E.spark(from + ">" + res.to, () => {
    s.flying = false; s.focus = res.to; S.min = false;
    if (win) s.won = true;
    if (end) s.done = true;
    render();
    E.pulse(res.to);
    if (win) setTimeout(() => E.celebrate(GAME.targetId), dur(500));
    if (end) setTimeout(finish, dur(win ? 2600 : 1700));
  });
}

async function finish() {
  const s = st();
  if (s.revealed) return;
  s.done = true; s.revealed = true; s.view = "overview"; s.focus = "results"; s.reject = null;
  S.min = isPhone();
  render();
  if (isPhone()) toast("Here's everyone's map. Tap Results below for your score.");
  if (!s.saved) {
    s.saved = true;
    const route = {
      pid: s.pid, game: GAME.id, won: s.won, jumps: s.steps.length, at: Date.now(),
      steps: s.steps.map(x => ({ from: x.from, to: x.to, name: nameOf(x.to), fromName: nameOf(x.from), fact: x.fact, color: x.color })),
    };
    api("routes", { uid: CAP.uid, route }).catch(() => {});
  }
  loadCrowd(); loadRef();
}

async function loadCrowd() {
  const s = st(), game = GAME;
  let routes = [], available = false;
  try {
    const d = await api("routes?game=" + encodeURIComponent(game.id));
    routes = (Array.isArray(d && d.routes) ? d.routes : []).filter(r => r.pid !== s.pid);
    available = true;
  } catch (_) {}
  s.crowd = { routes, available };
  render();
}

async function loadRef() {
  const s = st(), game = GAME;
  s.refLoading = true; render();
  try {
    const d = await api("route?game=" + encodeURIComponent(game.id));
    if (Array.isArray(d && d.chain) && d.chain.length) s.ref = d.chain;
  } catch (_) {
  } finally { s.refLoading = false; render(); }
}

// ---------- What the map holds ----------
let BEST_ROUTE = null;
function spec() {
  const s = st(), N = new Map(), L = new Map();
  const addN = (id, o) => { if (!N.has(id)) N.set(id, { id, ...o }); return N.get(id); };
  const addL = (a, b, kind, extra = {}) => { const key = a + ">" + b; if (!L.has(key)) L.set(key, { key, source: a, target: b, kind, ...extra }); return L.get(key); };
  addN(GAME.startId, { kind: "start", label: GAME.start });
  addN(GAME.targetId, { kind: "target", label: GAME.target });
  s.steps.forEach((x, i) => {
    addN(x.to, { kind: x.to === GAME.targetId ? "target" : "topic", label: nameOf(x.to), parent: x.from });
    Object.assign(addL(x.from, x.to, "hop"), { me: true, order: i });
  });
  if (s.pending) { addN("ghost", { kind: "ghost", label: s.pending.typed, parent: s.pending.from }); addL(s.pending.from, "ghost", "ghost"); }
  if (!s.done && s.cur !== GAME.targetId) addL(s.cur, GAME.targetId, "pull", { rest: isPhone() ? 30 + (s.dist[s.cur] ?? 5) * 22 : 46 + (s.dist[s.cur] ?? 5) * 44 });
  BEST_ROUTE = null;
  if (s.revealed) {
    let seq = 0;
    const routes = (s.crowd && s.crowd.routes) || [];
    routes.forEach(r => r.steps.forEach(x => {
      const isT = x.to === GAME.targetId;
      addN(x.to, { kind: isT ? "target" : "crowd", label: String(x.name || x.to).slice(0, 60), parent: x.from, delay: seq++ * 50 });
      if (x.from !== GAME.startId && !N.has(x.from)) addN(x.from, { kind: "crowd", label: String(x.fromName || x.from).slice(0, 60), delay: seq++ * 50 });
      const l = addL(x.from, x.to, "crowd", { crowd: true, delay: seq * 50 });
      l.w = (l.w || 0) + 1;
    }));
    const mine = s.won ? { steps: s.steps, mine: true } : null;
    const winners = routes.filter(r => r.won).concat(mine ? [mine] : []);
    BEST_ROUTE = winners.sort((a, b) => a.steps.length - b.steps.length)[0] || null;
    if (BEST_ROUTE) BEST_ROUTE.steps.forEach((x, i) => { const l = L.get(x.from + ">" + x.to); if (l) Object.assign(l, { best: true, bestOrder: i }); });
    if (s.ref) {
      let prev = GAME.startId;
      s.ref.forEach((c, i) => {
        const id = tid(c.name), isT = id === GAME.targetId;
        addN(id, { kind: isT ? "target" : "crowd", label: c.name, parent: prev, delay: seq++ * 50 });
        Object.assign(addL(prev, id, "ref", { delay: seq * 50 }), { ref: true, refOrder: i });
        prev = id;
      });
    }
  }
  if (s.revealed) markRoutes(s, N, L);
  const subject = s.pending ? "ghost" : (s.focus === "results" ? null : s.focus);
  return { nodes: [...N.values()], links: [...L.values()], subject };
}

// Once the map is revealed, every stop and jump learns which routes went through it (so tapping a
// stop can light those routes end to end), how far along those routes it sits (so the map can lay
// itself out from the start to the target). Busier stops win a label first.
function markRoutes(s, N, L) {
  const paths = [];
  paths.push({ key: "me", steps: s.steps, won: s.won });
  ((s.crowd && s.crowd.routes) || []).forEach((r, i) => paths.push({ key: "c" + i, steps: r.steps, won: !!r.won }));
  if (s.ref) {
    let prev = GAME.startId;
    paths.push({ key: "ref", won: true, steps: s.ref.map(c => { const x = { from: prev, to: tid(c.name) }; prev = x.to; return x; }) });
  }
  const along = new Map();
  paths.forEach(p => {
    const n = p.steps.length;
    p.steps.forEach((x, j) => {
      const l = L.get(x.from + ">" + x.to), nd = N.get(x.to);
      if (l) (l.rs ||= new Set()).add(p.key);
      if (!nd) return;
      (nd.rs ||= new Set()).add(p.key);
      // A route that arrived spans the whole way; one that stopped short ends before the target.
      const a = along.get(x.to) || [0, 0];
      a[0] += p.won ? (j + 1) / n : (j + 1) / (n + 1); a[1]++;
      along.set(x.to, a);
    });
  });
  N.forEach(nd => {
    if (nd.kind === "start") { nd.depth = 0; nd.rs = new Set(paths.map(p => p.key)); return; }
    if (nd.kind === "target") { nd.depth = 1; return; }
    const a = along.get(nd.id);
    if (a) nd.depth = a[0] / a[1];
  });
}

// Every jump that touches a stop, in and out: yours, Claude's route, and other players' once the
// map is revealed. A jump's fact is on the link, so each one explains itself.
function jumpsAt(id) {
  const s = st(), J = new Map();
  const add = (from, fromName, to, toName, fact, src) => {
    if (from !== id && to !== id) return;
    const key = from + ">" + to;
    let j = J.get(key);
    if (!j) J.set(key, j = { key, from, to, fromName, toName, fact, routes: 0, real: 0, mine: false, ref: false, rank: 9 });
    const rank = { mine: 0, ref: 1, real: 2, example: 3 }[src];
    if (rank < j.rank && fact) Object.assign(j, { fact, fromName, toName, rank });
    if (src === "mine") { if (j.mine) return; j.mine = true; }
    if (src === "ref") j.ref = true; else j.routes++;
    if (src === "real") j.real++;
  };
  s.steps.forEach(x => add(x.from, nameOf(x.from), x.to, nameOf(x.to), x.fact, "mine"));
  if (s.revealed) {
    if (s.ref) { let prev = GAME.start; s.ref.forEach(c => { add(tid(prev), prev, tid(c.name), c.name, c.fact, "ref"); prev = c.name; }); }
    ((s.crowd && s.crowd.routes) || []).forEach(r => r.steps.forEach(x =>
      add(x.from, String(x.fromName || x.from), x.to, String(x.name || x.to), x.fact, r.example ? "example" : "real")));
  }
  const order = (a, b) => a.rank - b.rank || b.routes - a.routes;
  const all = [...J.values()];
  return { ins: all.filter(j => j.to === id).sort(order), outs: all.filter(j => j.from === id).sort(order) };
}

// Where a node's story comes from: the best way in (yours first, then Claude's, then a real player's)
function infoFor(id) {
  const s = st(), ins = jumpsAt(id).ins;
  const mine = s.steps.findLastIndex(x => x.to === id);
  if (mine >= 0) { const x = s.steps[mine]; return { key: x.from + ">" + id, from: x.from, fromName: nameOf(x.from), fact: x.fact, mine, color: x.color }; }
  const j = ins[0];
  if (!j) return null;
  if (j.ref) return { key: j.key, fromName: j.fromName, fact: j.fact, ref: true };
  const people = ins.reduce((n, x) => n + x.routes, 0), real = ins.reduce((n, x) => n + x.real, 0);
  return { key: j.key, fromName: j.fromName, fact: j.fact, people, onlyExamples: real === 0 };
}

// Every way into a stop and out of it, each with its story
function jumpsHTML(id, toldKey) {
  const { ins, outs } = jumpsAt(id);
  const who = j => {
    const others = j.routes - (j.mine ? 1 : 0), parts = [];
    if (j.mine) parts.push("you");
    if (j.ref) parts.push("Claude");
    if (others) parts.push(`${others} ${j.mine ? "other " : ""}${others === 1 ? "route" : "routes"}`);
    return parts.join(" · ");
  };
  // The jump the card's main story tells keeps its place in the list, without repeating the story
  const item = (j, otherId, otherName, arrow, told) => `<li><button data-focus="${esc(otherId)}"><span class="n">${arrow}</span><span><b>${esc(otherName)}</b> <span class="who">${esc(who(j))}</span><br><span class="sm">${told ? "The story above." : esc(j.fact)}</span></span></button></li>`;
  let h = "";
  if (ins.length) h += `<p class="sub">How people got here</p><ol class="chain jumps">${ins.map(j => item(j, j.from, j.fromName, "←", j.key === toldKey)).join("")}</ol>`;
  if (outs.length) h += `<p class="sub">${id === GAME.startId ? "Where people went first" : "Where people went next"}</p><ol class="chain jumps">${outs.map(j => item(j, j.to, j.toName, "→")).join("")}</ol>`;
  return h;
}

// ---------- Card ----------
function distLine(id) {
  const d = st().dist[id];
  if (d == null) return "";
  if (d === 0) return `<b>You made it to ${esc(GAME.target)}.</b>`;
  return `About <b>${d} jump${d > 1 ? "s" : ""}</b> from ${esc(GAME.target)}.`;
}
const tile = c => `<i class="tile ${c}" aria-hidden="true"></i>`;
const colorWord = { green: "Closer", yellow: "No closer", grey: "Further away" };

function moveHTML() {
  const s = st();
  if (s.done) return s.revealed ? "" : "";
  if (s.focus !== s.cur && s.focus !== "results") {
    const mine = s.focus === GAME.startId || s.steps.some(x => x.to === s.focus);
    if (!mine) return `<p class="note">Other people's stops are on the map once you finish. You're at <b>${esc(nameOf(s.cur))}</b>.</p><button class="ghostbtn" data-go="${esc(s.cur)}">Go back to ${esc(nameOf(s.cur))}</button>`;
    return `<button class="ghostbtn" data-here="${esc(s.focus)}">Continue from ${esc(nameOf(s.focus))}</button><p class="note">Free: going back to a stop you've visited doesn't use a jump.</p>`;
  }
  const busy = !!(s.pending || s.flying);
  const left = GAME.max - s.steps.length;
  let status = `${left} jump${left === 1 ? "" : "s"} left. A rejected stop doesn't count.`;
  let cls = "";
  if (s.pending) { status = `Checking the link to “${esc(s.pending.typed)}”<span class="dots"><i>.</i><i>.</i><i>.</i></span>`; cls = "busy"; }
  else if (s.reject) { status = `<b>Not quite.</b> ${esc(s.reject.reason)}`; cls = "bad"; }
  else if (CAP.noAi) status = "Claude isn't available right now, so only links other players have already found will work.";
  return `<form class="move" id="move" autocomplete="off">
      <label for="next">Where next from <b>${esc(nameOf(s.cur))}</b>?</label>
      <div class="field"><input id="next" name="next" maxlength="60" placeholder="A person, place, thing or idea" value="${esc(s.typed)}" ${busy ? "disabled" : ""} enterkeyhint="go"><button class="go" type="submit" ${busy ? "disabled" : ""}>Go</button></div>
      <p class="why ${cls}" aria-live="polite">${status}</p>
    </form>
    ${s.steps.length ? `<button class="linkbtn" data-giveup>I'm stuck, show me the answer</button>` : ""}`;
}

function rewardHTML() {
  return `<div class="reward"><span class="k">You made it. One more surprise</span><p>${esc(GAME.targetFact)}</p></div>`;
}

function resultsHTML() {
  const s = st();
  const n = s.steps.length;
  let head;
  if (s.won) head = `<h2>${esc(GAME.target)} in <em>${n} jump${n > 1 ? "s" : ""}</em>.</h2><p>${s.ref ? (n < s.ref.length ? `Claude needed ${s.ref.length}. You beat it.` : n === s.ref.length ? `Claude needed ${s.ref.length} too.` : `Claude did it in ${s.ref.length}.`) : ""}</p>`;
  else if (s.gaveUp) head = `<h2>You stopped at <em>${esc(nameOf(s.cur))}</em>.</h2><p>Here's how others got there, and Claude's own route.</p>`;
  else head = `<h2>Out of jumps at <em>${esc(nameOf(s.cur))}</em>.</h2><p>Here's how others got there, and Claude's own route.</p>`;
  if (s.won) head += rewardHTML();
  const tiles = `<p class="tiles" aria-label="Your jumps">${s.steps.map(x => COLOR_EMOJI[x.color]).join("")}${s.won ? "🎯" : ""}</p>`;
  const routes = s.crowd ? s.crowd.routes : null;
  let crowdLine = "";
  if (!s.crowd) crowdLine = `<p class="note">Loading everyone's routes…</p>`;
  else if (!s.crowd.available) crowdLine = `<p class="note">Everyone's routes can't be loaded in this view.</p>`;
  else if (!routes.length) crowdLine = `<p class="note">You're the first to finish this one. Every route anyone plays, including your next try, appears on this map.</p>`;
  else {
    const won = routes.filter(r => r.won).length;
    const ex = routes.filter(r => r.example).length;
    crowdLine = `<p class="note">${routes.length} other ${routes.length === 1 ? "route" : "routes"} so far${ex ? ` (${ex === routes.length ? (ex === 1 ? "it's an example" : "all examples") : `${ex} of them examples`} written for this prototype)` : ""}, ${won} reached ${esc(GAME.target)}.${BEST_ROUTE && !BEST_ROUTE.mine ? ` The shortest route took ${BEST_ROUTE.steps.length} jump${BEST_ROUTE.steps.length === 1 ? "" : "s"}.` : ""} Brighter threads are hops more people took. Tap any stop to light up every route through it and read its story.</p>`;
  }
  const refList = s.ref
    ? `<ol class="chain">${s.ref.map((c, i) => `<li><button data-focus="${esc(tid(c.name))}"><span class="n" style="color:var(--mint)">${pad2(i + 1)}</span><span><b>${esc(c.name)}</b><br><span class="sm">${esc(c.fact)}</span></span></button></li>`).join("")}</ol>`
    : s.refLoading ? `<p class="note">Claude is finding its own route…</p>` : `<p class="note">Claude's route isn't available in this view.</p>`;
  const mine = `<ol class="chain">${s.steps.map((x, i) => `<li><button data-focus="${esc(x.to)}"><span class="n">${pad2(i + 1)}</span><span>${tile(x.color)} <b>${esc(nameOf(x.to))}</b><br><span class="sm">from ${esc(nameOf(x.from))}</span></span></button></li>`).join("")}</ol>`;
  return `${head}${tiles}
    <div class="legend"><span><i style="background:#ffc7ad"></i>Your path</span><span><i style="background:var(--mint)"></i>Claude's route</span><span><i style="background:var(--coral)"></i>Shortest route found</span><span><i style="background:rgba(185,177,255,.6)"></i>Other players</span></div>
    ${crowdLine}
    <p class="sub">Claude's route</p>${refList}
    <p class="sub">Your path</p>${mine}
    <p class="sub">Share</p>
    <pre class="share" id="share">${esc(shareText())}</pre>
    <div class="row"><button class="ghost" data-copy>Copy</button><button class="ghost" data-reset>Play again</button><span class="note" id="copied" aria-live="polite"></span></div>`;
}

function shareText() {
  const s = st();
  return `tangent #${GAME.n} ${GAME.emoji}\n${s.steps.map(x => COLOR_EMOJI[x.color]).join("")}${s.won ? "🎯" : ""}\n` +
    (s.won ? `${GAME.target} in ${s.steps.length} jumps` : `Didn't reach ${GAME.target}`);
}

function cardHTML(anim) {
  const s = st();
  let tag, body, back = "", badge = "", cls = "";
  if (s.focus === "results") { tag = "Results"; cls = " res"; body = resultsHTML(); }
  else if (s.focus === GAME.startId) {
    tag = `No. ${GAME.n} · Start`; cls = " origin";
    body = `<h2 class="qtitle big">${esc(GAME.start)}</h2><p class="kicker">Did you know?</p><p class="fact">${esc(GAME.fact)}</p>
      <p class="brief">Get from <b>${esc(GAME.start)}</b> to <b>${esc(GAME.target)}</b> in ${GAME.max} jumps or fewer. Name any person, place, thing or idea with a real connection to where you are. Claude checks the link and tells you the story behind it.</p>${jumpsHTML(GAME.startId)}`;
  } else {
    const info = infoFor(s.focus);
    const name = nameOf(s.focus) !== s.focus ? nameOf(s.focus) : (E.labelOf(s.focus) || s.focus);
    if (info && info.mine != null) {
      tag = `Jump ${info.mine + 1} · ${esc(name)}`;
      badge = `<span class="badge ${info.color}">${colorWord[info.color]}</span>`;
      const step = s.steps[info.mine];
      back = step.from && !s.done ? `<button class="back" data-go="${esc(step.from)}" aria-label="Back to ${esc(nameOf(step.from))}">← Back</button>` : "";
      body = `<p class="via">${esc(info.fromName)} → <b>${esc(name)}</b></p><p class="fact">${esc(info.fact)}</p>${s.focus === GAME.targetId ? rewardHTML() : `<div class="meta">${distLine(s.focus)}</div>`}${jumpsHTML(s.focus, info.key)}`;
    } else if (info) {
      tag = info.ref ? `Claude's route · ${esc(name)}` : info.onlyExamples ? `Example route · ${esc(name)}` : `Found by others · ${esc(name)}`;
      body = `<p class="via">${esc(info.fromName)} → <b>${esc(name)}</b></p><p class="fact">${esc(info.fact)}</p>${info.people ? `<div class="meta"><b>${info.people}</b> ${info.people === 1 ? "route goes" : "routes go"} here${info.onlyExamples ? ", all of them examples written for this prototype" : ""}.</div>` : ""}${jumpsHTML(s.focus, info.key)}`;
    } else {
      tag = esc(name);
      body = s.focus === GAME.targetId ? `<p class="fact">Today's target. Name stops that bring you closer to it.</p>` : `<p class="note">No story for this stop yet.</p>`;
    }
  }
  if (s.focus !== "results") body += moveHTML();
  if (s.done && s.focus !== "results") body += `<button class="cta" data-focus="results">${s.revealed ? "Back to results" : "See how you did"}</button>`;
  return `<div class="chead">${back}<span class="t" data-min-head>${tag}</span><span class="r">${badge}<button class="round" data-min aria-label="${S.min ? "Expand card" : "Minimize card"}">${S.min ? "+" : "–"}</button></span></div>
    <div class="cbody${cls}${anim ? " anim" : ""}">${body}</div>`;
}

function statusHTML() {
  const s = st(), d = s.dist[s.cur], h = d == null ? 12 : warmthOf(d);
  const word = d == null ? "First jump tells" : d === 0 ? "There!" : `${d} away`;
  return `<span>Jump <b>${s.steps.length}</b> of ${GAME.max}</span><span class="heatbar" style="--p:${Math.max(4, h)}%;--c:${heatColor(h)}" title="How close you are to ${esc(GAME.target)}"><i></i></span><span><b style="color:${heatColor(h)}">${word}</b></span>`;
}

function crumbsHTML() {
  const s = st();
  const items = [[GAME.startId, GAME.start, ""], ...s.steps.map((x, i) => [x.to, `${i + 1}. ${nameOf(x.to)}`, x.color])];
  if (s.done) items.push(["results", "Results", ""]);
  return items.map(([id, l, c]) => `<button class="pill" data-crumb="${esc(id)}" aria-current="${s.focus === id}">${c ? tile(c) : ""}${esc(l)}</button>`).join('<span class="sep">›</span>');
}

let toastTimer;
function toast(msg) {
  const el = $("toast"); el.textContent = msg; el.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 2800);
}
function layout() {
  app.style.setProperty("--ft", $("hudTop").offsetHeight + 2 + "px");
  app.style.setProperty("--fb", $("hudBot").offsetHeight + 2 + "px");
}

function render() {
  const s = st();
  const inp = $("next");
  let hadFocus = false, sel = null;
  if (inp) { s.typed = inp.value; hadFocus = document.activeElement === inp; sel = [inp.selectionStart, inp.selectionEnd]; }
  const sp = spec();
  $("goal").innerHTML = `<span class="dot2"></span><span class="from">${esc(GAME.start)}</span> → <b>${esc(GAME.target)}</b> · ${GAME.max} jumps`;
  $("status").innerHTML = statusHTML();
  $("crumbs").innerHTML = crumbsHTML();
  $("ctrl").innerHTML = `<span class="hint">Drag to turn · right-drag or two fingers to move · scroll to zoom</span><button class="pill" data-puzzles>Puzzles</button><button class="pill" data-view>${s.view === "overview" ? "Follow" : "See all"}</button>`;
  $("splashNo").textContent = "Pick a puzzle";
  $("puzzles").innerHTML = GAMES.map((x, i) => {
    const d = S.d[i], first = x.fact.split(/(?<=\.)\s/)[0];
    const state = d.won ? `Reached in ${d.steps.length}` : d.done ? "Finished" : d.steps.length ? `${d.steps.length} jump${d.steps.length > 1 ? "s" : ""} in` : "";
    return `<button class="puzzle" data-pick="${i}"><span class="pn">No. ${x.n}</span><span class="pf"><span class="pr">${esc(x.start)} <i>→</i> ${esc(x.target)}</span><span class="pq">${esc(first)}</span></span><span class="pt">${state ? `<small>${state}</small>` : ""}</span></button>`;
  }).join("");
  const anim = s.shownFocus !== s.focus;
  s.shownFocus = s.focus;
  const f = $("float");
  f.innerHTML = cardHTML(anim);
  f.classList.toggle("min", S.min);
  f.classList.toggle("leaving", !!s.flying);
  f.classList.toggle("hidden", !S.started);
  if (anim) f.scrollTop = 0;
  const ni = $("next");
  if (ni && hadFocus && !ni.disabled) { ni.focus(); if (sel) try { ni.setSelectionRange(sel[0], sel[1]); } catch (_) {} }
  const cur = $("crumbs").querySelector('[aria-current="true"]'), cr = $("crumbs");
  if (cur) cr.scrollLeft = Math.max(0, cur.offsetLeft + cur.offsetWidth - cr.clientWidth + 8);
  app.scrollTop = 0; app.scrollLeft = 0;
  layout();
  E.update(sp);
}

function focusNode(id) {
  const s = st();
  if (s.pending || s.flying || id === "ghost") return;
  if (id === GAME.targetId && !s.steps.some(x => x.to === id) && !s.revealed) { toast(`That's today's target. Name stops that bring you closer to ${GAME.target}.`); return; }
  s.focus = id; S.min = false; render();
}

app.addEventListener("submit", e => {
  if (e.target.id !== "move") return;
  e.preventDefault();
  const v = $("next").value;
  if (isPhone()) $("next").blur();
  submitHop(v);
});

app.addEventListener("click", e => {
  if (e.target.closest("[data-min-head]") && isPhone()) { S.min = !S.min; render(); return; }
  const t = e.target.closest("button");
  if (!t) return;
  const s = st();
  if (t.dataset.pick != null) { pick(+t.dataset.pick); return; }
  if (t.hasAttribute("data-puzzles")) { if (s.pending || s.flying) return; showPicker(); return; }
  if (t.dataset.here) { if (s.pending || s.flying) return; s.cur = t.dataset.here; s.focus = s.cur; s.reject = null; render(); const ni = $("next"); if (ni && !isPhone()) ni.focus(); return; }
  if (t.dataset.go) {
    if (s.pending || s.flying) return;
    s.focus = t.dataset.go; if (!s.done) { s.cur = t.dataset.go; s.reject = null; }
    S.min = false; render(); return;
  }
  const f = t.dataset.crumb || t.dataset.focus;
  if (f) { focusNode(f); return; }
  if (t.hasAttribute("data-giveup")) { if (s.pending || s.flying) return; s.gaveUp = true; finish(); return; }
  if (t.hasAttribute("data-min")) { S.min = !S.min; render(); return; }
  if (t.hasAttribute("data-view")) { s.view = s.view === "overview" ? "follow" : "overview"; render(); return; }
  if (t.hasAttribute("data-reset")) { S.d[S.g] = fresh(GAME); S.min = false; loadStartDist(); E.reset(); render(); E.intro(false); return; }
  if (t.hasAttribute("data-copy")) {
    const txt = shareText(), out = $("copied");
    const fallback = () => { const r = document.createRange(); r.selectNodeContents($("share")); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); out.textContent = "Selected. Copy it with your keyboard."; };
    try { navigator.clipboard.writeText(txt).then(() => { out.textContent = "Copied."; }, fallback); } catch (_) { fallback(); }
  }
});
app.addEventListener("mouseover", e => {
  const t = e.target.closest("[data-focus],[data-crumb],[data-go],[data-here]");
  E.hl(t ? (t.dataset.focus || t.dataset.crumb || t.dataset.go || t.dataset.here) : null);
});

function pick(i) {
  const same = S.started && i === S.g;
  if (!same) { S.g = i; GAME = GAMES[i]; st().shownFocus = null; E.reset(); loadStartDist(); }
  S.started = true; S.min = false;
  app.classList.remove("pre");
  $("splash").classList.add("gone");
  render();
  if (!same) E.intro(true);
  setTimeout(() => { const ni = $("next"); if (ni && !isPhone()) ni.focus(); }, 900);
}
function showPicker() {
  app.classList.add("pre");
  $("splash").classList.remove("gone");
  render();
}
// ---------- 3D engine ----------
const E = (() => {
  let ok = !!window.THREE;
  const canvas = $("gl"), labelsEl = $("labels");
  let renderer;
  if (ok) { try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" }); } catch (e) { ok = false; } }
  const noop = () => {};
  if (!ok) {
    setTimeout(() => toast("This browser couldn't draw the 3D map. The cards still work."), 400);
    return { update: noop, spark: (k, done) => done(), pulse: noop, burst: noop, celebrate: noop, reset: noop, hl: noop, intro: noop, aim: noop, kindOf: () => null, labelOf: () => null };
  }
  const V = THREE.Vector3;
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x0b0a18, 0.0019);
  const camera = new THREE.PerspectiveCamera(50, 1, 1, 6000);
  const FOV = 50 * Math.PI / 180;
  let W = 1, H = 1;

  const mk = draw => { const c = document.createElement("canvas"); c.width = c.height = 128; draw(c.getContext("2d"), 128); return new THREE.CanvasTexture(c); };
  const tex = {
    disc: mk((g, s) => { const r = s / 2 - 3; const gr = g.createRadialGradient(s * 0.38, s * 0.34, 1, s / 2, s / 2, r); gr.addColorStop(0, "#ffffff"); gr.addColorStop(0.55, "#f0f0f0"); gr.addColorStop(1, "#a8a8a8"); g.fillStyle = gr; g.beginPath(); g.arc(s / 2, s / 2, r, 0, 7); g.fill(); }),
    ring: mk((g, s) => { g.strokeStyle = "#fff"; g.lineWidth = s * 0.07; g.beginPath(); g.arc(s / 2, s / 2, s / 2 - s * 0.08, 0, 7); g.stroke(); }),
    dash: mk((g, s) => { g.strokeStyle = "#fff"; g.lineWidth = s * 0.065; g.setLineDash([s * 0.1, s * 0.075]); g.beginPath(); g.arc(s / 2, s / 2, s / 2 - s * 0.08, 0, 7); g.stroke(); }),
    halo: mk((g, s) => { const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2); gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.18, "rgba(255,255,255,0.5)"); gr.addColorStop(0.45, "rgba(255,255,255,0.12)"); gr.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = gr; g.fillRect(0, 0, s, s); }),
  };
  const add = THREE.AdditiveBlending;
  const sprite = (map, opts = {}) => new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, ...opts }));

  const world = new THREE.Group(); scene.add(world);
  let dust;
  {
    const n = 2200, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    const palette = [new THREE.Color(0xb9a6ff), new THREE.Color(0xffc2a8), new THREE.Color(0xffffff), new THREE.Color(0x8fd8ff)];
    for (let i = 0; i < n; i++) {
      const r = 260 + Math.pow(Math.random(), 0.6) * 1500, th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
      pos[i * 3] = r * Math.sin(ph) * Math.cos(th); pos[i * 3 + 1] = r * Math.cos(ph) * 0.6; pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
      const c = palette[i % 4]; col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    dust = new THREE.Points(g, new THREE.PointsMaterial({ size: 5, map: tex.halo, vertexColors: true, transparent: true, opacity: 0.8, depthWrite: false, blending: add }));
    scene.add(dust);
    for (let i = 0; i < 26; i++) {
      const b = sprite(tex.halo, { blending: add, opacity: 0.05 + Math.random() * 0.06, color: [0xff9e7a, 0xb9a6ff, 0x8fd8ff][i % 3], fog: false });
      const r = 300 + Math.random() * 900, th = Math.random() * 7, y = (Math.random() - 0.5) * 600;
      b.position.set(Math.cos(th) * r, y, Math.sin(th) * r); b.scale.setScalar(160 + Math.random() * 380);
      scene.add(b);
    }
  }

  const rig = { target: new V(), radius: 1600, theta: 0.8, phi: 1.05, thetaGoal: 0.8, phiGoal: 1.15, ox: 0, oy: 0 };
  let lastInteract = -1e9, time = 0, last = performance.now(), introUntil = 0, zoomMul = 1;
  let facedAxis = false;
  let nodes = [], links = [], linkVis = new Map(), subjectId = null, hlId = null, hoverId = null, dying = [];
  const fx = [];
  const store = () => st().nodes;
  const SEG = 22;

  function heat3(h) { return new THREE.Color().setHSL((222 - 214 * h / 100) / 360, Math.min(1, (70 + h * 0.15) / 100), (60 - h * 0.06) / 100).getHex(); }
  function look(n) {
    const s = st();
    const L = { map: tex.disc, color: 0xffffff, glow: 0xffffff, size: 4, halo: 0.45, core: false, cls: "", always: true };
    if (n.kind === "start") return { ...L, color: 0xfff3ea, glow: 0xff9e7a, size: 9, halo: 0.95, core: true, cls: "start" };
    if (n.kind === "target") return { ...L, map: s.won || s.revealed ? tex.disc : tex.ring, color: 0xff6a5c, glow: 0xff6a5c, size: 8, halo: 0.85, core: s.won, cls: "target", pulse: !s.won };
    if (n.kind === "ghost") return { ...L, map: tex.dash, color: 0xeeeaff, glow: 0xffc2a8, size: 6, halo: 0.55, cls: "unseen", pulse: true };
    if (n.kind === "crowd") return { ...L, color: 0xa9a3d6, glow: 0x7c78a8, size: 4.8, halo: 0.25, cls: "crowd", always: false };
    const c = heat3(warmthOf(s.dist[n.id]));
    return { ...L, color: c, glow: c, size: 6.5, halo: 0.7, core: true, cls: "explored" };
  }

  function makeVis(n) {
    const grp = new THREE.Group();
    const halo = sprite(tex.halo, { blending: add });
    const body = sprite(tex.disc, { depthWrite: true, alphaTest: 0.5 });
    const core = sprite(tex.halo, { blending: add, color: 0xffffff });
    const hit = sprite(null, { opacity: 0 });
    const lab = sprite(null, { depthWrite: true, alphaTest: 0.03, fog: false });
    lab.visible = false;
    hit.userData.id = n.id; lab.userData.id = n.id;
    grp.add(halo, body, core, hit, lab);
    world.add(grp);
    return { grp, halo, body, core, hit, lab, born: time, scale: 0 };
  }
  function disposeVis(v) { world.remove(v.grp); v.grp.children.forEach(c => c.material.dispose()); }

  // framed labels drawn into the scene, so orbs and nearer frames hide them by depth
  const labCache = new Map();
  const LSTYLE = {
    base: { text: "#ffffff", border: "rgba(255,255,255,0.28)", bg: "rgba(22,19,44,0.92)" },
    unseen: { text: "#f4f1ff", border: "rgba(255,255,255,0.45)", dash: true },
    explored: { text: "#efe9ff", border: "rgba(185,166,255,0.85)" },
    target: { text: "#ffc4bb", border: "rgba(255,106,92,1)", weight: 600 },
    crowd: { text: "#e3def8", border: "rgba(255,255,255,0.24)", size: 11.5 },
    ans: { border: "rgba(126,240,208,0.55)", weight: 450 },
    q: { border: "rgba(255,194,158,0.7)" },
    start: { serif: true, border: "rgba(255,194,158,0.55)", size: 15 },
  };
  function labelTex(text, cls) {
    const key = cls + "|" + text;
    if (labCache.has(key)) return labCache.get(key);
    const parts = cls.split(" ").filter(Boolean);
    const st0 = Object.assign({ size: 12, weight: 500 }, LSTYLE.base, ...parts.map(p => LSTYLE[p] || {}));
    const focus = parts.includes("focus"), hlit = parts.includes("hl");
    if (focus) Object.assign(st0, { serif: true, size: 15.5, text: "#ffffff", bg: "rgba(24,20,46,0.96)" });
    if (hlit && !focus) Object.assign(st0, { text: "#ffffff", border: "rgba(255,255,255,0.7)" });
    const K = 3, fs = st0.size * K;
    const font = st0.serif ? `italic 400 ${fs}px "Instrument Serif", Georgia, serif` : `${st0.weight} ${fs}px Geist, "Helvetica Neue", Arial, sans-serif`;
    const c = document.createElement("canvas"), g = c.getContext("2d");
    g.font = font;
    const maxText = (focus ? 250 : 200) * K;
    let s = text;
    if (g.measureText(s).width > maxText) { while (s.length > 4 && g.measureText(s + "…").width > maxText) s = s.slice(0, -1); s = s.trimEnd() + "…"; }
    const padX = (st0.serif ? 11 : 10) * K, h = Math.round(fs * 1.25 + 9 * K), w = Math.ceil(g.measureText(s).width + padX * 2), m = 2 * K;
    c.width = w + m * 2; c.height = h + m * 2;
    g.font = font; g.textBaseline = "middle"; g.textAlign = "center";
    const r = 9 * K, x = m, y = m;
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
    g.fillStyle = st0.bg; g.fill();
    g.lineWidth = (focus ? 1.6 : 1.2) * K;
    if (focus) { const gr = g.createLinearGradient(x, 0, x + w, 0); gr.addColorStop(0, "#ffc29e"); gr.addColorStop(0.5, "#ff8db6"); gr.addColorStop(1, "#b9a6ff"); g.strokeStyle = gr; }
    else g.strokeStyle = st0.border;
    if (st0.dash) g.setLineDash([4 * K, 3 * K]);
    g.stroke(); g.setLineDash([]);
    g.fillStyle = st0.text; g.fillText(s, x + w / 2, y + h / 2 + K * 0.6);
    const t = new THREE.CanvasTexture(c); t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
    const out = { tex: t, w: c.width / K, h: c.height / K };
    labCache.set(key, out);
    return out;
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { labCache.clear(); store().forEach(o => { if (o.vis) o.vis.labKey = null; }); });

  function update(sp) {
    const s = st(), map = store();
    const keep = new Set(sp.nodes.map(n => n.id));
    for (const [id, o] of [...map.entries()]) if (!keep.has(id)) { if (o.vis) { o.vis.dieAt = time; dying.push(o.vis); } map.delete(id); }
    let changed = false;
    nodes = sp.nodes.map(n => {
      let o = map.get(n.id);
      if (!o) {
        const p = n.parent && map.get(n.parent);
        const r = new V(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(10);
        o = { pos: p ? p.pos.clone().add(r) : (n.kind === "start" ? new V() : new V(150, 40, -90)), vel: new V() };
        map.set(n.id, o); changed = true;
      }
      if (o.kind !== n.kind) changed = true;
      for (const k of ["crowd", "delay", "label", "parent", "rs", "depth"]) delete o[k];
      Object.assign(o, n);
      if (!o.vis) { o.vis = makeVis(o); o.vis.born = time + (o.delay || 0) / 1000; }
      o.look = look(o);
      const v = o.vis;
      v.body.material.map = o.look.map; v.body.material.color.setHex(o.look.color); v.body.material.needsUpdate = true;
      v.halo.material.color.setHex(o.look.glow);
      v.core.visible = o.look.core;
      return o;
    });
    const byId = new Map(nodes.map(n => [n.id, n]));
    const maxW = Math.max(1, ...sp.links.map(l => l.crowd ? (l.w || 1) : 0));
    const keepL = new Set();
    links = sp.links.map(l => {
      keepL.add(l.key);
      let v = linkVis.get(l.key);
      if (!v) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array((SEG + 1) * 3), 3));
        const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ transparent: true, depthWrite: false, blending: add }));
        line.frustumCulled = false; world.add(line);
        const axis = new V(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
        v = { line, axis, born: time + (l.delay || 0) / 1000, pulse: null };
        linkVis.set(l.key, v); changed = true;
      }
      const o = { ...l, s: byId.get(l.source), t: byId.get(l.target), vis: v };
      o.rest = l.rest || (l.kind === "hop" ? 64 : l.kind === "ghost" ? 40 : l.kind === "ref" ? 60 : 54);
      let color = 0xb7b1ff, op = 0.3;
      if (l.kind === "ghost") { color = 0xffd9c7; op = 0.55; }
      if (l.kind === "pull") op = 0;
      if (l.crowd) { color = 0xa9a3d6; op = 0.1 + 0.55 * Math.sqrt((l.w || 1) / maxW); }
      if (l.ref) { color = 0x7ef0d0; op = 0.85; }
      if (l.best) { color = 0xff6a5c; op = 0.95; }
      if (l.me) { color = 0xffc7ad; op = 0.92; }
      v.color = color; v.op = op;
      v.line.material.color.setHex(color);
      const wantPulse = l.me || l.best || l.ref;
      if (wantPulse && !v.pulse) { v.pulse = sprite(tex.halo, { blending: add }); v.pulse.scale.setScalar(5); world.add(v.pulse); }
      if (!wantPulse && v.pulse) { world.remove(v.pulse); v.pulse.material.dispose(); v.pulse = null; }
      if (v.pulse) v.pulse.material.color.setHex(l.me ? 0xffe3d6 : l.best ? 0xff9a8c : 0xb8ffe9);
      return o;
    }).filter(l => l.s && l.t);
    for (const [key, v] of [...linkVis.entries()]) if (!keepL.has(key)) { world.remove(v.line); v.line.geometry.dispose(); v.line.material.dispose(); if (v.pulse) { world.remove(v.pulse); v.pulse.material.dispose(); } linkVis.delete(key); }
    if (s.revealed && !facedAxis) { facedAxis = true; rig.thetaGoal = Math.round(rig.thetaGoal / (2 * Math.PI)) * 2 * Math.PI; rig.phiGoal = 1.3; }
    if (!s.revealed) facedAxis = false;
    if (sp.subject !== subjectId) { subjectId = sp.subject; pan.set(0, 0, 0); if (S.started && !s.revealed && subjectId === "ghost") rig.thetaGoal += 0.3; }
    if (changed) alpha = Math.max(alpha, 0.9);
  }

  // physics
  let alpha = 1;
  const weight = n => n.kind === "start" ? 3 : n.kind === "topic" || n.kind === "target" ? 2 : n.kind === "crowd" ? 1 : 0.9;
  const tmp = new V();
  const AXIS = 300;
  function step() {
    if (alpha < 0.003) return;
    const N = nodes.length, axis = st().revealed;
    for (let i = 0; i < N; i++) {
      const a = nodes[i], wa = weight(a);
      for (let j = i + 1; j < N; j++) {
        const b = nodes[j];
        tmp.subVectors(a.pos, b.pos);
        let d2 = tmp.lengthSq();
        if (d2 < 1) { tmp.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5); d2 = 1; }
        if (d2 > 160000) continue;
        tmp.normalize().multiplyScalar(560 * wa * weight(b) / d2 * alpha);
        a.vel.add(tmp); b.vel.sub(tmp);
      }
    }
    links.forEach(l => {
      tmp.subVectors(l.t.pos, l.s.pos);
      const len = Math.max(0.01, tmp.length());
      tmp.multiplyScalar((len - l.rest) / len * 0.09 * alpha);
      l.s.vel.add(tmp); l.t.vel.sub(tmp);
    });
    nodes.forEach(n => {
      if (axis) {
        n.vel.y -= n.pos.y * 0.0014 * alpha; n.vel.z -= n.pos.z * 0.0014 * alpha;
        if (n.depth != null) n.vel.x += (n.depth * AXIS - n.pos.x) * 0.03 * alpha;
      } else n.vel.addScaledVector(n.pos, -0.0014 * alpha);
      n.vel.multiplyScalar(0.8);
      if (n.vel.length() > 8) n.vel.setLength(8);
      if (n.kind === "start") { n.pos.set(0, 0, 0); n.vel.set(0, 0, 0); }
      else if (axis && n.kind === "target") { n.pos.lerp(TARGET_AT, 0.06); n.vel.set(0, 0, 0); }
      else n.pos.add(n.vel);
    });
    alpha *= 0.988;
  }

  const TARGET_AT = new V(AXIS, 0, 0);
  const P0 = new V(), P1 = new V(), M = new V(), OUT = new V();
  function curvePoint(l, t, out) {
    P0.copy(l.s.pos); P1.copy(l.t.pos);
    M.addVectors(P0, P1).multiplyScalar(0.5);
    tmp.subVectors(P1, P0); const len = tmp.length();
    tmp.cross(l.vis.axis).normalize().multiplyScalar(len * 0.16);
    M.add(tmp);
    const u = 1 - t;
    return out.set(u * u * P0.x + 2 * u * t * M.x + t * t * P1.x, u * u * P0.y + 2 * u * t * M.y + t * t * P1.y, u * u * P0.z + 2 * u * t * M.z + t * t * P1.z);
  }

  // interaction
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const ptrs = new Map(); let downAt = null, moved = 0, pinch0 = 0, mid0 = null, panning = false;
  // Moving the point the map turns around: two fingers, a trackpad swipe, or right- or shift-drag
  const pan = new V(), PR = new V(), PU = new V();
  function panBy(dx, dy) {
    const perPx = rig.radius * 2 * Math.tan(FOV / 2) / H;
    PR.setFromMatrixColumn(camera.matrixWorld, 0); PU.setFromMatrixColumn(camera.matrixWorld, 1);
    pan.addScaledVector(PR, -dx * perPx).addScaledVector(PU, dy * perPx);
    if (pan.length() > 1500) pan.setLength(1500);
    lastInteract = time;
  }
  const midOf = () => { const [a, b] = [...ptrs.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
  canvas.addEventListener("contextmenu", e => e.preventDefault());
  function hitAt(x, y) {
    const r = canvas.getBoundingClientRect();
    ndc.set((x - r.left) / r.width * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects(nodes.flatMap(n => n.vis.lab.visible ? [n.vis.hit, n.vis.lab] : [n.vis.hit]), false);
    return hits.length ? hits[0].object.userData.id : null;
  }
  canvas.addEventListener("pointerdown", e => {
    canvas.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    downAt = { x: e.clientX, y: e.clientY }; moved = 0; lastInteract = time;
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); mid0 = midOf(); }
    panning = ptrs.size === 1 && (e.button === 2 || e.shiftKey);
    canvas.classList.add("grabbing");
  });
  canvas.addEventListener("pointermove", e => {
    const p = ptrs.get(e.pointerId);
    if (!p) { if (e.pointerType === "mouse") { const id = hitAt(e.clientX, e.clientY); if (id !== hoverId) { hoverId = id; canvas.style.cursor = id ? "pointer" : ""; } } return; }
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    moved += Math.abs(dx) + Math.abs(dy); lastInteract = time;
    if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch0) zoomMul = Math.max(0.25, Math.min(4, zoomMul * (pinch0 / d))); pinch0 = d;
      const m = midOf(); if (mid0) panBy(m.x - mid0.x, m.y - mid0.y); mid0 = m;
      return;
    }
    if (panning) { panBy(dx, dy); return; }
    rig.thetaGoal -= dx * 0.006; rig.phiGoal = Math.max(0.35, Math.min(2.75, rig.phiGoal - dy * 0.005));
  });
  const up = e => {
    ptrs.delete(e.pointerId); canvas.classList.remove("grabbing");
    // Turning the map leaves the card as it is. A tap on a stop opens its card; a tap on empty
    // space folds the card down to its header, to leave the map to look at.
    if (ptrs.size === 0 && downAt && moved < 7 && e.button !== 2 && !panning) {
      const id = hitAt(e.clientX, e.clientY);
      if (id) focusNode(id);
      else if (S.started && !S.min) { S.min = true; render(); }
    }
    if (ptrs.size < 2) { pinch0 = 0; mid0 = null; }
    if (ptrs.size === 0) panning = false;
    downAt = null;
  };
  canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("pointerleave", () => { hoverId = null; });
  canvas.addEventListener("wheel", e => {
    e.preventDefault(); lastInteract = time;
    // A pinch on a trackpad arrives as a wheel with ctrl; a two-finger swipe as a wheel with
    // sideways or fine-grained steps; a mouse wheel as whole notches, which zoom.
    const swipe = !e.ctrlKey && e.deltaMode === 0 && (e.deltaX !== 0 || !Number.isInteger(e.deltaY) || Math.abs(e.deltaY) < 50);
    if (swipe) { panBy(-e.deltaX, -e.deltaY); return; }
    zoomMul = Math.max(0.25, Math.min(4, zoomMul * (1 + e.deltaY * (e.ctrlKey ? 0.01 : 0.0012))));
  }, { passive: false });

  // framing
  function region() {
    const c = $("float").getBoundingClientRect(), a = app.getBoundingClientRect();
    const card = { left: c.left - a.left, right: c.right - a.left, top: c.top - a.top, bottom: c.bottom - a.top };
    const top = $("hudTop").offsetHeight, bot = $("hudBot").offsetHeight;
    if (!S.started) return { x0: 0, x1: W, y0: 0, y1: H, card: null };
    if (isPhone()) return { x0: 0, x1: W, y0: top, y1: Math.max(top + 150, card.top - 8), card };
    return { x0: 0, x1: Math.max(260, card.left - 16), y0: top, y1: H - bot, card };
  }
  const C0 = new V();
  // The stop the card is about once the map is revealed, or null when it shows the results
  function exploring() {
    const s = st();
    if (!S.started || !s.revealed || !subjectId) return null;
    return nodes.find(n => n.id === subjectId) || null;
  }
  function frameGoal(R) {
    const s = st();
    let set = nodes, center;
    if (s.view !== "overview" && subjectId && S.started) {
      const ids = new Set([subjectId]);
      links.forEach(l => { if (l.kind === "pull") return; if (l.s.id === subjectId) ids.add(l.t.id); if (l.t.id === subjectId) ids.add(l.s.id); });
      if (!s.steps.length) ids.add(GAME.targetId);
      set = nodes.filter(n => ids.has(n.id));
      const sn = nodes.find(n => n.id === subjectId);
      center = sn ? sn.pos : C0;
      // a phone's opening shot holds only the start and the target: frame the pair around its
      // middle, not around the start, so the camera comes in close enough to show the orbs
      if (isPhone() && !s.steps.length && set.length > 1) {
        C0.set(0, 0, 0); set.forEach(n => C0.add(n.pos)); C0.multiplyScalar(1 / set.length); center = C0;
      }
    } else if (exploring()) {
      // Exploring the finished map from the cards: frame the routes through the stop being read
      const lr = routesThrough(exploring().id);
      if (lr) set = nodes.filter(n => lr.nodes.has(n.id));
      C0.set(0, 0, 0); set.forEach(n => C0.add(n.pos)); C0.multiplyScalar(1 / Math.max(1, set.length)); center = C0;
    } else {
      C0.set(0, 0, 0); set.forEach(n => C0.add(n.pos)); C0.multiplyScalar(1 / Math.max(1, set.length)); center = C0;
    }
    let rad = 0; set.forEach(n => { rad = Math.max(rad, n.pos.distanceTo(center)); });
    const ov = s.view === "overview";
    rad = ov ? rad * 0.82 + 12 : rad + 28;
    const fy = (R.y1 - R.y0) / H, fx = (R.x1 - R.x0) / W, aspect = W / H;
    const dist = Math.max(70, rad / (Math.tan(FOV / 2) * Math.min(fy, aspect * fx) * 0.94));
    return { center, dist: Math.min(2400, dist), ox: W / 2 - (R.x0 + R.x1) / 2, oy: H / 2 - (R.y0 + R.y1) / 2 };
  }
  function resize() {
    W = app.clientWidth; H = app.clientHeight;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setSize(W, H, false);
    camera.aspect = W / H; camera.updateProjectionMatrix();
  }
  addEventListener("resize", () => { resize(); layout(); });
  resize();

  // labels: pinned under their orb in screen space, but living in the scene so depth hides them.
  // The start, the target, your own stops and the stop you're on or pointing at always have one.
  // Other players' stops in view get one nearest the camera first (only those on the lit routes,
  // while routes are lit), as long as it doesn't overlap a label already placed; each label fades
  // in and out, so they come and go as the map turns, zooms and moves.
  const PRJ = new V();
  function drawLabels(dt, R) {
    const s = st();
    const focusId = s.done ? (s.focus !== "results" ? s.focus : null) : s.cur;
    const tanH = 2 * Math.tan(FOV / 2);
    const placed = [], cands = [];
    const fade = 1 - Math.exp(-dt * 7);
    nodes.forEach(n => {
      const v = n.vis, lab = v.lab;
      const isFocus = n.id === focusId && (n.kind !== "crowd" || s.revealed);
      const isHl = n.id === hlId || n.id === hoverId;
      v.labWant = 0;
      if (!S.started || v.scale < 0.2) return;
      PRJ.copy(n.pos).project(camera);
      if (PRJ.z > 1) return;
      const sx = (PRJ.x + 1) / 2 * W, sy = (1 - PRJ.y) / 2 * H;
      const cls = n.look.cls + (isFocus ? " focus" : "") + (isHl && !isFocus ? " hl" : "");
      const text = n.label || "";
      const key = cls + "|" + text;
      if (v.labKey !== key) { v.lt = labelTex(text, cls); lab.material.map = v.lt.tex; lab.material.needsUpdate = true; v.labKey = key; }
      const dist = Math.max(1, camera.position.distanceTo(n.pos));
      const pxPerUnit = H / (tanH * dist);
      const k = Math.max(0.72, Math.min(1.2, Math.pow(rig.radius / dist, 0.4)));
      const hpx = v.lt.h * k, wpx = v.lt.w * k, orbPx = n.look.size * v.scale * pxPerUnit;
      v.lab_ = { pxPerUnit, hpx, wpx, orbPx, isFocus, isHl, dist };
      const box = { x0: sx - wpx / 2, x1: sx + wpx / 2, y0: sy + orbPx, y1: sy + orbPx + hpx + 3 };
      if (isFocus || isHl || n.look.always) { v.labWant = 1; placed.push(box); return; }
      if (lit && !lit.nodes.has(n.id)) return;
      if (sx < R.x0 || sx > R.x1 || sy < R.y0 || sy > R.y1) return;
      cands.push({ v, box, dist, w: n.rs ? n.rs.size : 1 });
    });
    // nearest the camera first, busier stops a little ahead; a label already showing holds its place, so they don't flicker
    const near = Math.min(...cands.map(c => c.dist)), far = Math.max(...cands.map(c => c.dist)), span = Math.max(1, far - near);
    cands.forEach(c => { c.score = 3 * (far - c.dist) / span + 0.4 * Math.log2(1 + c.w) + (c.v.labA > 0.5 ? 0.6 : 0); });
    cands.sort((a, b) => b.score - a.score);
    const max = isPhone() ? 5 : 10, pad = 4;
    let shown = 0;
    for (const c of cands) {
      if (shown >= max) break;
      const b = c.box;
      if (placed.some(p => b.x0 < p.x1 + pad && b.x1 > p.x0 - pad && b.y0 < p.y1 + pad && b.y1 > p.y0 - pad)) continue;
      placed.push(b); c.v.labWant = 1; shown++;
    }
    nodes.forEach(n => {
      const v = n.vis, lab = v.lab, m = v.lab_;
      v.labA = (v.labA || 0) + ((v.labWant || 0) - (v.labA || 0)) * (RM ? 1 : fade);
      if (!m || v.labA < 0.02) { lab.visible = false; v.lab_ = null; return; }
      lab.scale.set(m.wpx / m.pxPerUnit, m.hpx / m.pxPerUnit, 1);
      lab.center.set(0.5, 1 + (m.orbPx + 3) / m.hpx);
      if (lab.material.depthTest === m.isFocus) { lab.material.depthTest = !m.isFocus; lab.renderOrder = m.isFocus ? 10 : 0; lab.material.needsUpdate = true; }
      const base = m.isFocus || m.isHl ? 1 : Math.max(0.88, Math.min(1, 1.7 - m.dist / (rig.radius * 1.3)));
      lab.material.opacity = base * v.labA;
      lab.visible = true;
      v.lab_ = null;
    });
  }

  // effects
  function spark(key, done) {
    const l = links.find(x => x.key === key);
    if (!l || RM) { done(); return; }
    const head = sprite(tex.halo, { blending: add, color: 0xffffff }); head.scale.setScalar(16);
    const glow = sprite(tex.halo, { blending: add, color: 0xffb38a }); glow.scale.setScalar(34);
    world.add(head, glow);
    fx.push({ t0: time + 0.02, len: 0.7, tick(t) {
      const u = Math.min(1, Math.max(0, t)), e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      curvePoint(l, e, OUT); head.position.copy(OUT); glow.position.copy(OUT);
      trail(OUT);
      if (u >= 1) { world.remove(head, glow); head.material.dispose(); glow.material.dispose(); burst(l.t.id, 0xffd2bd, 34); done(); return true; }
    } });
  }
  function trail(p) {
    const s = sprite(tex.halo, { blending: add, color: 0xffc2a8, opacity: 0.8 }); s.position.copy(p).add(new V((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2)); s.scale.setScalar(7);
    world.add(s);
    fx.push({ t0: time, len: 0.6, tick(t) { s.material.opacity = 0.8 * (1 - t); s.scale.setScalar(7 * (1 - t * 0.6)); if (t >= 1) { world.remove(s); s.material.dispose(); return true; } } });
  }
  function burst(id, color, count = 36) {
    if (RM) return;
    const n = nodes.find(x => x.id === id); if (!n) return;
    const pos = new Float32Array(count * 3), vel = [];
    for (let i = 0; i < count; i++) { pos.set([n.pos.x, n.pos.y, n.pos.z], i * 3); vel.push(new V(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(18 + Math.random() * 30)); }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 4.5, map: tex.halo, color, transparent: true, depthWrite: false, blending: add }));
    world.add(pts);
    let prev = 0;
    fx.push({ t0: time, len: 1.3, tick(t) {
      const dt = (t - prev) * 1.3; prev = t;
      const a = g.attributes.position.array;
      for (let i = 0; i < count; i++) { a[i * 3] += vel[i].x * dt; a[i * 3 + 1] += vel[i].y * dt; a[i * 3 + 2] += vel[i].z * dt; vel[i].multiplyScalar(0.94); }
      g.attributes.position.needsUpdate = true;
      pts.material.opacity = 1 - t * t;
      if (t >= 1) { world.remove(pts); g.dispose(); pts.material.dispose(); return true; }
    } });
  }
  function pulse(id) {
    if (RM) return;
    const n = nodes.find(x => x.id === id); if (!n) return;
    [0, 0.18].forEach(delay => {
      const r = sprite(tex.ring, { blending: add, color: n.look.glow, opacity: 0.9 });
      n.vis.grp.add(r);
      fx.push({ t0: time + delay, len: 1.1, tick(t) { const e = 1 - Math.pow(1 - Math.max(0, t), 3); r.scale.setScalar(n.look.size * 2 * (1 + e * 4)); r.material.opacity = 0.9 * (1 - e); if (t >= 1) { if (n.vis) n.vis.grp.remove(r); r.material.dispose(); return true; } } });
    });
  }
  function celebrate(targetId) {
    const me = links.filter(l => l.me).sort((a, b) => a.order - b.order);
    me.forEach((l, i) => fx.push({ t0: time + i * 0.14, len: 0.35, tick(t) { l.vis.line.material.color.setHex(0xff8a7a); return t >= 1; } }));
    setTimeout(() => { burst(targetId, 0xff6a5c, 70); burst(targetId, 0xffc76b, 50); pulse(targetId); burst(GAME.startId, 0xffd2bd, 40); }, dur(me.length * 140 + 100));
  }
  function hl(id) { hlId = id; }
  // The routes through the stop under the pointer, or the one being read, with all their stops and jumps
  let lit = null;
  const litCache = new Map();
  function routesThrough(id) {
    const n = id && st().revealed && nodes.find(x => x.id === id);
    if (!n || !n.rs) return null;
    const key = id + "|" + nodes.length + "|" + links.length;
    if (litCache.has(key)) return litCache.get(key);
    if (litCache.size > 200) litCache.clear();
    const out = { nodes: new Set([id]), links: new Set() };
    links.forEach(l => { if (l.rs && [...l.rs].some(k => n.rs.has(k))) { out.links.add(l.key); out.nodes.add(l.s.id); out.nodes.add(l.t.id); } });
    litCache.set(key, out);
    return out;
  }
  // Hovering a stop lights its routes; otherwise the stop being read does
  function litRoutes() { const ex = exploring(); return (lit = routesThrough(hoverId || hlId) || routesThrough(ex && ex.id)); }
  // swing the camera so it looks at an answer from the side away from the thread that leads in
  function aim(id) {
    const n = store().get(id), l = links.find(x => x.t.id === id && x.kind === "hop");
    if (!n || !l) return;
    const dir = new V().subVectors(n.pos, l.s.pos).normalize();
    C0.set(0, 0, 0); nodes.forEach(m => C0.add(m.pos)); C0.multiplyScalar(1 / Math.max(1, nodes.length));
    const away = new V().subVectors(n.pos, C0); if (away.lengthSq() > 1) dir.addScaledVector(away.normalize(), 0.6).normalize();
    const phi = Math.max(0.6, Math.min(2.5, Math.acos(Math.max(-1, Math.min(1, dir.y)))));
    const theta = Math.atan2(dir.x, dir.z) + (isPhone() ? 0.62 : 0.42);
    let dth = theta - rig.thetaGoal; dth = ((dth + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    rig.thetaGoal += dth; rig.phiGoal = phi; lastInteract = time;
  }
  function reset() {
    S.d.forEach(dd => dd.nodes.forEach(o => { if (o.vis) { disposeVis(o.vis); o.vis = null; } }));
    dying.forEach(disposeVis); dying = [];
    for (const v of linkVis.values()) { world.remove(v.line); v.line.geometry.dispose(); v.line.material.dispose(); if (v.pulse) { world.remove(v.pulse); v.pulse.material.dispose(); } }
    linkVis.clear(); nodes = []; links = []; subjectId = null; alpha = 1; zoomMul = 1; pan.set(0, 0, 0);
    fx.length = 0; world.children.slice().forEach(c => world.remove(c));
  }
  function intro(full) {
    rig.radius = full ? 1700 : 700; rig.theta = rig.thetaGoal - (full ? 1.6 : 0.8); rig.phi = 0.75;
    rig.phiGoal = 1.18; introUntil = time + (full ? 3.2 : 1.6); zoomMul = 1;
  }

  // main loop
  // Marks the stop being explored: a steady ring and one that keeps spreading out from it
  const marker = sprite(tex.ring, { blending: add, color: 0xffb38a, depthTest: false }), markerIn = sprite(tex.ring, { color: 0xffd2bd, depthTest: false });
  marker.renderOrder = markerIn.renderOrder = 9; marker.visible = markerIn.visible = false;
  scene.add(marker, markerIn);
  const easeBack = t => { const c1 = 2.2, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now; time += dt;
    const s = st();
    step(); step();
    const litRoutesNow = litRoutes();
    nodes.forEach(n => {
      const v = n.vis, L = n.look;
      const t = (time - v.born) / 0.75;
      v.scale = RM ? (time >= v.born ? 1 : 0.001) : t <= 0 ? 0.001 : t >= 1 ? 1 : Math.max(0.001, easeBack(t));
      v.grp.position.copy(n.pos);
      const sc = v.scale, sz = L.size;
      const pul = L.pulse && !RM ? 0.75 + 0.35 * Math.sin(time * 3.2) : 1;
      const lit = n.id === hlId || n.id === hoverId || n.id === subjectId, lit2 = litRoutesNow;
      v.body.scale.setScalar(sz * 2 * sc * (lit && n.kind !== "start" ? 1.2 : 1));
      v.halo.scale.setScalar(sz * 7.5 * sc * pul * (lit ? 1.3 : 1));
      const dim = lit2 && !lit2.nodes.has(n.id);
      v.halo.material.opacity = Math.min(1, L.halo * (lit ? 1.6 : 1)) * (dim ? 0.2 : 1);
      v.body.material.opacity = dim ? 0.3 : 1;
      v.core.scale.setScalar(sz * 1.3 * sc);
      v.hit.scale.setScalar(Math.max(sz * 3.2, 11));
    });
    {
      const ex = exploring();
      marker.visible = markerIn.visible = !!ex && ex.vis.scale > 0.5;
      if (ex) {
        const u = RM ? 0.5 : (time * 0.7) % 1, sz = ex.look.size;
        marker.position.copy(ex.pos);
        const r = Math.max(sz * 4.4, 22);
        marker.scale.setScalar(r * (1 + u * 1.6));
        marker.material.opacity = 1 - u;
        markerIn.position.copy(ex.pos); markerIn.scale.setScalar(r);
      }
    }
    dying = dying.filter(v => { const t = (time - v.dieAt) / 0.3; if (t >= 1) { disposeVis(v); return false; } v.grp.scale.setScalar(Math.max(0.001, 1 - t)); v.lab.visible = false; return true; });
    links.forEach(l => {
      const v = l.vis, a = v.line.geometry.attributes.position.array;
      for (let i = 0; i <= SEG; i++) { curvePoint(l, i / SEG, OUT); a[i * 3] = OUT.x; a[i * 3 + 1] = OUT.y; a[i * 3 + 2] = OUT.z; }
      v.line.geometry.attributes.position.needsUpdate = true;
      const appear = Math.max(0, Math.min(1, (time - v.born) / 0.6));
      const ex = exploring();
      const lit = (hlId && (l.s.id === hlId || l.t.id === hlId)) || (ex && l.kind !== "pull" && (l.s.id === ex.id || l.t.id === ex.id));
      const onRoute = litRoutesNow && litRoutesNow.links.has(l.key);
      const op = !litRoutesNow ? v.op * (lit ? 2.5 : 1) : onRoute ? Math.max(0.55, v.op) * 1.6 : v.op * 0.12;
      v.line.material.opacity = Math.min(1, op * appear);
      if (v.pulse) { curvePoint(l, ((time * 0.45 + (l.me ? l.order : (l.bestOrder || 0)) * 0.21) % 1), OUT); v.pulse.position.copy(OUT); v.pulse.material.opacity = 0.9 * appear; }
    });
    for (let i = fx.length - 1; i >= 0; i--) { const f = fx[i]; if (time < f.t0) continue; if (f.tick((time - f.t0) / f.len)) fx.splice(i, 1); }
    // camera: turn by itself only on the splash or when exploring the finished map
    const R = region(), g = frameGoal(R);
    const k = 1 - Math.exp(-dt * (time < introUntil ? 1.15 : 3.4));
    PR.copy(g.center).add(pan); rig.target.lerp(PR, k);
    rig.radius += (g.dist * zoomMul - rig.radius) * k;
    const reading = S.started && !s.revealed && !S.min;
    if (!RM && !reading && !s.revealed && time - lastInteract > 6 && ptrs.size === 0) rig.thetaGoal += dt * (S.started ? 0.05 : 0.09);
    rig.theta += (rig.thetaGoal - rig.theta) * (1 - Math.exp(-dt * 3.2));
    rig.phi += (rig.phiGoal - rig.phi) * (1 - Math.exp(-dt * 3.2));
    rig.ox += (g.ox - rig.ox) * k; rig.oy += (g.oy - rig.oy) * k;
    camera.position.set(
      rig.target.x + rig.radius * Math.sin(rig.phi) * Math.sin(rig.theta),
      rig.target.y + rig.radius * Math.cos(rig.phi),
      rig.target.z + rig.radius * Math.sin(rig.phi) * Math.cos(rig.theta));
    camera.lookAt(rig.target);
    camera.setViewOffset(W, H, rig.ox, rig.oy, W, H);
    // a phone's tall screen puts the camera far back; keep the fog thin enough there that what it frames keeps its colour
    let fogGoal = s.view === "overview" ? 0.0008 : 0.0019;
    if (isPhone()) fogGoal = Math.min(fogGoal, 0.5 / Math.max(1, rig.radius));
    scene.fog.density += (fogGoal - scene.fog.density) * k;
    dust.rotation.y = time * 0.006;
    renderer.render(scene, camera);
    drawLabels(dt, R);
  }
  requestAnimationFrame(frame);

  return { update, spark, pulse, burst, celebrate, reset, hl, intro, aim, kindOf: id => (store().get(id) || {}).kind, labelOf: id => (store().get(id) || {}).label };
})();


// ---------- Boot ----------
render();
loadStartDist();
