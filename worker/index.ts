// Tangent's Worker: serves the page from public/, asks Claude whether a hop holds, and keeps the
// shared store in D1. The prompts live here, not in the page, so the API can only be used to play.
//
//   POST /api/judge     { game, from, fromName, typed } -> the verdict, with both stops' distances
//   GET  /api/distance  ?game&id                        -> a stop's saved distance, if any
//   GET  /api/route     ?game                           -> Claude's own route, if one has been posted
//   POST /api/route     { game, chain }  + Bearer token -> store Claude's own route (written outside the game)
//   GET  /api/routes    ?game                           -> everyone's finished routes for a puzzle
//   POST /api/routes    { uid, route }                  -> save a finished route

import Anthropic from "@anthropic-ai/sdk";
import { gameById, tid, type Game } from "../public/shared.js";
import { DISTANCE_SCHEMA, JUDGE_SCHEMA, distancePrompt, judgePrompt } from "./prompts";
import { PLAYER_ID, addPlay, clampDist, cleanChain, cleanRoute, linkKey, routesFor, type Player } from "./store";
import example1 from "./seed/example-1.json";
import example2 from "./seed/example-2.json";
import example3 from "./seed/example-3.json";

export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  /** Limits how often one visitor can make the Worker ask Claude. */
  CLAUDE_LIMIT?: RateLimit;
  ANTHROPIC_API_KEY?: string;
  /** Only for local testing against a stand-in API. */
  ANTHROPIC_BASE_URL?: string;
  /** Lets whoever runs the game post Claude's own route for a puzzle. Without it, nobody can. */
  ROUTE_TOKEN?: string;
}

/** Judging needs care; a distance is a quick guess. */
const MODEL = "claude-opus-5-5";
const QUICK_MODEL = "claude-haiku-5-5";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const fail = (code: string, status: number, detail?: string) => json(detail ? { code, detail } : { code }, status);

// detail says more than code where that helps whoever runs the game, e.g. why Claude is unavailable.
class Problem extends Error {
  constructor(public code: string, public status: number, public detail?: string) { super(code); }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    try {
      await ready(env.DB);
      const route = req.method + " " + url.pathname;
      switch (route) {
        case "POST /api/judge": return json(await judgeHop(req, env));
        case "GET /api/distance": return json(await savedDistance(url, env));
        case "GET /api/route": return json(await claudeRoute(url, env));
        case "POST /api/route": return json(await postClaudeRoute(req, env));
        case "GET /api/routes": return json(await crowd(url, env));
        case "POST /api/routes": return json(await saveRoute(req, env));
        default: return fail("not_found", 404);
      }
    } catch (e) {
      if (e instanceof Problem) return fail(e.code, e.status, e.detail);
      console.error(e);
      return fail("server", 500);
    }
  },
} satisfies ExportedHandler<Env>;

// ---------- The store ----------

let tablesReady = false;
/** Make the tables on first use, and put the example players in (refreshed from the seed files, which nobody else can write). */
async function ready(db: D1Database) {
  if (tablesReady) return;
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS links (key TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS topics (game TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, distance INTEGER NOT NULL, PRIMARY KEY (game, id))"),
    db.prepare("CREATE TABLE IF NOT EXISTS refs (game TEXT PRIMARY KEY, chain TEXT NOT NULL, at INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS players (uid TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL)"),
    ...[example1, example2, example3].map((x, i) =>
      db.prepare("INSERT OR REPLACE INTO players (uid, data, at) VALUES (?, ?, ?)").bind(`example-${i + 1}`, JSON.stringify(x), x.at)),
  ]);
  tablesReady = true;
}

async function topicDistance(db: D1Database, game: Game, id: string): Promise<number | null> {
  if (id === game.targetId) return 0;
  const row = await db.prepare("SELECT distance FROM topics WHERE game = ? AND id = ?").bind(game.id, id).first<{ distance: number }>();
  return row ? row.distance : null;
}

/**
 * A stop's distance to the puzzle's target. The first one given is saved, so everyone sees the
 * same number: from the store, else the judge's estimate, else a quick question to Claude.
 */
async function resolveDistance(env: Env, game: Game, id: string, name: string, guess: number | null): Promise<number | null> {
  const saved = await topicDistance(env.DB, game, id);
  if (saved != null) return saved;
  let d = guess;
  if (d == null) {
    try { d = clampDist((await ask(env, distancePrompt(name, game), DISTANCE_SCHEMA, QUICK_MODEL, "low")).distance); } catch (_) { d = null; }
  }
  if (d != null) await env.DB.prepare("INSERT OR IGNORE INTO topics (game, id, name, distance) VALUES (?, ?, ?, ?)").bind(game.id, id, name.slice(0, 60), d).run();
  return d;
}

// ---------- Endpoints ----------

async function body(req: Request): Promise<Record<string, unknown>> {
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") throw new Problem("bad_request", 400);
  return b as Record<string, unknown>;
}

function gameOf(v: unknown): Game {
  const g = gameById(String(v));
  if (!g) throw new Problem("unknown_game", 400);
  return g;
}

const clean = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

interface Link { ok: true; from: string; typed: string; to: string; name: string; fact: string; distance: number | null; fromDistance: number | null; target: string; at: number }

async function judgeHop(req: Request, env: Env) {
  const b = await body(req);
  const game = gameOf(b.game);
  const from = clean(b.from, 70), typed = clean(b.typed, 60), fromName = clean(b.fromName, 60) || from;
  if (!/^t-[a-z0-9-]{1,60}$/.test(from) || !typed) throw new Problem("bad_request", 400);
  const key = linkKey(from, typed);

  // Links are topic to topic, so a hop judged in one puzzle is reused in every puzzle.
  const row = await env.DB.prepare("SELECT data FROM links WHERE key = ?").bind(key).first<{ data: string }>();
  let link: Link;
  let cached = false;
  if (row) {
    const saved = JSON.parse(row.data) as Link;
    // Its distances were for the puzzle it was judged in.
    const same = saved.target === game.targetId;
    link = { ...saved, distance: same ? saved.distance : null, fromDistance: same ? saved.fromDistance : null };
    cached = true;
  } else {
    await limit(req, env);
    const r = await ask(env, judgePrompt(fromName, typed, game), JUDGE_SCHEMA, MODEL, "low");
    const name = clean(r.name || typed, 60) || typed;
    const to = tid(name);
    if (r.ok !== true || !r.fact) return { ok: false, reason: clean(r.reason, 200) || "That link isn't specific enough." };
    if (to === from) return { ok: false, reason: "That's where you already are. Name somewhere new." };
    link = {
      ok: true, from, typed, to, name, fact: clean(r.fact, 400),
      distance: clampDist(r.distance), fromDistance: clampDist(r.from_distance), target: game.targetId, at: Date.now(),
    };
    // Rejections are never saved, so a better-worded try can still get through.
    await env.DB.prepare("INSERT OR IGNORE INTO links (key, data, at) VALUES (?, ?, ?)").bind(key, JSON.stringify(link), link.at).run();
  }
  const isTarget = link.to === game.targetId;
  const name = isTarget ? game.target : link.name;
  const fromDistance = await resolveDistance(env, game, from, fromName, link.fromDistance);
  const distance = isTarget ? 0 : await resolveDistance(env, game, link.to, name, link.distance);
  return { ok: true, cached, to: link.to, name, fact: link.fact, distance, fromDistance };
}

async function savedDistance(url: URL, env: Env) {
  const game = gameOf(url.searchParams.get("game"));
  return { distance: await topicDistance(env.DB, game, clean(url.searchParams.get("id"), 70)) };
}

async function claudeRoute(url: URL, env: Env) {
  const game = gameOf(url.searchParams.get("game"));
  const row = await env.DB.prepare("SELECT chain FROM refs WHERE game = ?").bind(game.id).first<{ chain: string }>();
  return { chain: row ? JSON.parse(row.chain) : [] };
}

/**
 * Claude's own route is written outside the game (in a Claude session) and posted here by whoever
 * runs it, with ROUTE_TOKEN. A new post replaces the puzzle's old route.
 */
async function postClaudeRoute(req: Request, env: Env) {
  if (!env.ROUTE_TOKEN?.trim()) throw new Problem("forbidden", 403, "token_missing");
  if (!sameText(req.headers.get("authorization") || "", "Bearer " + env.ROUTE_TOKEN.trim())) throw new Problem("forbidden", 403);
  const b = await body(req);
  const game = gameOf(b.game);
  const chain = cleanChain(b.chain, game);
  if (!chain) throw new Problem("bad_request", 400, `chain must be 1 to 6 { name, fact } stops after ${game.start}, none repeated, ending at ${game.target}`);
  await env.DB.prepare("INSERT OR REPLACE INTO refs (game, chain, at) VALUES (?, ?, ?)").bind(game.id, JSON.stringify(chain), Date.now()).run();
  return { ok: true, game: game.id, chain };
}

/** Compares a token without giving away, by how long it takes, how much of it was right. */
function sameText(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  return x.byteLength === y.byteLength && crypto.subtle.timingSafeEqual(x, y);
}

async function crowd(url: URL, env: Env) {
  const game = gameOf(url.searchParams.get("game"));
  const { results } = await env.DB.prepare("SELECT uid, data FROM players ORDER BY at DESC LIMIT 500").all<{ uid: string; data: string }>();
  const players = results.map(r => ({ uid: r.uid, player: JSON.parse(r.data) as Player }));
  return { routes: routesFor(players, game.id) };
}

async function saveRoute(req: Request, env: Env) {
  const b = await body(req);
  const uid = String(b.uid ?? "");
  // A player writes only the document named by their own id; the examples aren't anyone's.
  if (!PLAYER_ID.test(uid) || uid.startsWith("example")) throw new Problem("bad_request", 400);
  const route = cleanRoute(b.route);
  if (!route) throw new Problem("bad_request", 400);
  const row = await env.DB.prepare("SELECT data FROM players WHERE uid = ?").bind(uid).first<{ data: string }>();
  const player = addPlay(row ? JSON.parse(row.data) as Player : null, route);
  await env.DB.prepare("INSERT INTO players (uid, data, at) VALUES (?, ?, ?) ON CONFLICT (uid) DO UPDATE SET data = excluded.data, at = excluded.at")
    .bind(uid, JSON.stringify(player), player.at).run();
  return { ok: true };
}

// ---------- Claude ----------

async function limit(req: Request, env: Env) {
  if (!env.CLAUDE_LIMIT) return;
  const ip = req.headers.get("cf-connecting-ip") || "local";
  const { success } = await env.CLAUDE_LIMIT.limit({ key: ip });
  if (!success) throw new Problem("rate_limited", 429);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function ask(env: Env, prompt: string, schema: Record<string, unknown>, model: string, effort: "low" | "medium"): Promise<any> {
  // Says only whether the key is there and has anything in it, never the key itself.
  if (env.ANTHROPIC_API_KEY === undefined) { console.error("No ANTHROPIC_API_KEY secret"); throw new Problem("no_ai", 503, "key_missing"); }
  if (!env.ANTHROPIC_API_KEY.trim()) { console.error("ANTHROPIC_API_KEY is set but empty"); throw new Problem("no_ai", 503, "key_empty"); }
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, baseURL: env.ANTHROPIC_BASE_URL || undefined, maxRetries: 1 });
  let res;
  try {
    res = model === MODEL
      // If a safety check declines a verdict, the API retries it on another model by itself.
      ? await client.beta.messages.create({
          model, max_tokens: 16000, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
          output_config: { effort, format: { type: "json_schema", schema } },
          messages: [{ role: "user", content: prompt }],
        })
      : await client.messages.create({
          model, max_tokens: 16000,
          output_config: { effort, format: { type: "json_schema", schema } },
          messages: [{ role: "user", content: prompt }],
        });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) throw new Problem("rate_limited", 429);
    if (e instanceof Anthropic.AuthenticationError) { console.error("Anthropic key rejected"); throw new Problem("no_ai", 503, "key_rejected"); }
    throw e;
  }
  if (res.stop_reason === "refusal") throw new Problem("refused", 422);
  const text = res.content.flatMap(b => b.type === "text" ? [b.text] : []).join("");
  try { return JSON.parse(text); } catch (_) { throw new Problem("invalid_json", 502); }
}
