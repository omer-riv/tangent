// The shared store's rules, kept apart from D1 so they can be tested: what a saved route may
// hold, how one player's routes are kept, and how everyone's routes are read back for a puzzle.

import { MAX_JUMPS, gameById, slug, tid, type Game } from "../public/shared.js";

export interface Step { from: string; to: string; name: string; fromName: string; fact: string; color: string }
export interface Route { pid: string; game: string; won: boolean; jumps: number; at: number; example?: boolean; steps: Step[] }
/** One player's document: up to PLAYS_KEPT finished routes for each puzzle. */
export interface Player { games: Record<string, Route[]>; at: number; example?: boolean }

export const PLAYS_KEPT = 20;
const MAX_STEPS = 12;
const COLORS = new Set(["green", "yellow", "grey"]);
const TOPIC_ID = /^t-[a-z0-9-]{1,60}$/;

export const PLAYER_ID = /^[A-Za-z0-9_-]{8,64}$/;

const text = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** A cached hop's key: the stop it leaves from and what was typed, read loosely. */
export const linkKey = (from: string, typed: string) => ("x__" + from + "__" + slug(typed)).slice(0, 190);

/** Clamp a hop count from Claude to 0..6, or null when it isn't a number. */
export function clampDist(v: unknown): number | null {
  const d = Math.round(Number(v));
  return Number.isFinite(d) ? Math.max(0, Math.min(6, d)) : null;
}

/** A route as a player sent it, cleaned, or null when it can't be one. */
export function cleanRoute(raw: unknown): Route | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const game = gameById(String(r.game));
  if (!game || !Array.isArray(r.steps)) return null;
  const steps: Step[] = [];
  for (const x of r.steps.slice(0, MAX_STEPS)) {
    if (!x || typeof x !== "object") return null;
    const s = x as Record<string, unknown>;
    // The prototype once saved the first step as leaving from "start".
    const from = s.from === "start" ? game.startId : String(s.from);
    const to = String(s.to);
    if (!TOPIC_ID.test(from) || !TOPIC_ID.test(to)) return null;
    steps.push({
      from, to, name: text(s.name, 60) || to, fromName: s.from === "start" ? game.start : text(s.fromName, 60) || from,
      fact: text(s.fact, 400), color: COLORS.has(String(s.color)) ? String(s.color) : "grey",
    });
  }
  if (!steps.length) return null;
  const pid = text(r.pid, 40).replace(/[^A-Za-z0-9_-]/g, "") || "x" + Date.now().toString(36);
  const at = Number(r.at);
  return { pid, game: game.id, won: r.won === true, jumps: steps.length, at: Number.isFinite(at) ? at : Date.now(), steps };
}

/** Add a finished route to a player's document, replacing an earlier save of the same play. */
export function addPlay(player: Player | null, route: Route, now = Date.now()): Player {
  const games: Record<string, Route[]> = { ...(player?.games || {}) };
  const plays = (games[route.game] || []).filter(r => r.pid !== route.pid);
  games[route.game] = plays.concat([route]).slice(-PLAYS_KEPT);
  return { games, at: now };
}

/** Everyone's routes for one puzzle, each with an id that is unique on the map. */
export function routesFor(players: { uid: string; player: Player }[], gameId: string): (Route & { id: string })[] {
  return players.flatMap(({ uid, player }) => (player.games?.[gameId] || []).flatMap((r, i) => {
    const clean = cleanRoute(r);
    return clean ? [{ ...clean, id: uid + ":" + i, example: !!(player.example || r.example) }] : [];
  }));
}

/** One stop on Claude's own route: its name and how it connects to the stop before. */
export interface RefStop { name: string; fact: string }

/**
 * Claude's route for a puzzle as it was posted, cleaned, or null when it can't be one: one to
 * six stops after the start, none repeated, the last one the puzzle's target. A leading copy of
 * the start is dropped, and the last stop takes the target's own name.
 */
export function cleanChain(raw: unknown, game: Game): RefStop[] | null {
  if (!Array.isArray(raw)) return null;
  const chain: RefStop[] = [];
  for (const x of raw) {
    if (!x || typeof x !== "object") return null;
    const s = x as Record<string, unknown>;
    const name = text(s.name, 60), fact = text(s.fact, 300);
    if (!name || !fact) return null;
    chain.push({ name, fact });
  }
  if (chain.length && tid(chain[0].name) === game.startId) chain.shift();
  if (!chain.length || chain.length > MAX_JUMPS) return null;
  const ids = chain.map(c => tid(c.name));
  if (ids.at(-1) !== game.targetId || new Set([game.startId, ...ids]).size !== ids.length + 1) return null;
  chain[chain.length - 1].name = game.target;
  return chain;
}
