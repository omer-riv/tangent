// PREVIEW BRANCH ONLY: a stress test for the map. Never merge this into main.
//
// Every puzzle's crowd map gets a pile of made-up routes, generated here in memory, so the shared
// preview database isn't touched. Nothing on this branch asks Claude: a hop is always accepted
// with a placeholder fact, and Claude's own route is a canned one.
//
// Puzzle 1 has a hand-written, realistic crowd of 55 routes (stress-d1.ts). The others are
// generated, to compare sizes: d1 (unused) 50 routes, d2 100, d3 25, d4 150, the rest 50.

import { tid, type Game } from "../public/shared.js";
import type { Route, Step } from "./store";
import { cleopatraCrowd } from "./stress-d1";

const SIZES: Record<string, number> = { d1: 50, d2: 100, d3: 25, d4: 150 };

const A = ["Amber", "Blue", "Copper", "Dusty", "Electric", "Frozen", "Golden", "Hidden", "Iron", "Jade", "Lunar", "Misty",
  "Neon", "Onyx", "Paper", "Quiet", "Rusty", "Silver", "Tidal", "Velvet", "Wild", "Young", "Crimson", "Hollow"];
const B = ["Lantern", "Harbor", "Engine", "Orchard", "Comet", "Library", "Canyon", "Violin", "Fortress", "Meadow", "Compass",
  "Glacier", "Bazaar", "Lighthouse", "Monastery", "Railway", "Telescope", "Tapestry", "Volcano", "Windmill", "Atlas", "Garden"];

/** A small seeded random number generator, so each puzzle's fake crowd is the same on every load. */
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cache = new Map<string, Route[]>();

/**
 * Made-up routes for a puzzle. Each new route either follows part of an earlier one and then
 * branches off, or starts fresh; on the way it sometimes rejoins a stop another route passed
 * through. About three in four reach the target; the rest stop short.
 */
export function fakeRoutes(game: Game): Route[] {
  const hit = cache.get(game.id);
  if (hit) return hit;
  // Puzzle 1 gets a hand-written, realistic crowd instead of generated noise.
  if (game.id === "d1") { const r = cleopatraCrowd(tid, 1796380000000); cache.set(game.id, r); return r; }
  const count = SIZES[game.id] ?? 50;
  const rand = rng(game.n * 7919);
  const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
  const names = new Map<string, string>([[game.startId, game.start], [game.targetId, game.target]]);
  const used = new Set<string>();
  const freshStop = () => {
    for (;;) {
      const name = pick(A) + " " + pick(B);
      const id = tid(name);
      if (!used.has(id)) { used.add(id); names.set(id, name); return id; }
    }
  };
  const paths: string[][] = [];
  for (let i = 0; i < count; i++) {
    const won = rand() < 0.75;
    const len = 2 + Math.floor(rand() * 5); // 2..6 jumps
    let path = [game.startId];
    // Share a prefix with an earlier route about half the time.
    if (paths.length && rand() < 0.55) {
      const base = pick(paths);
      const keep = 1 + Math.floor(rand() * Math.min(len - 1, base.length - 1));
      path = base.slice(0, keep + 1).filter(id => id !== game.targetId);
    }
    while (path.length < len + (won ? 0 : 1)) {
      // Now and then rejoin a stop someone else went through.
      const others = paths.flat().filter(id => id !== game.startId && id !== game.targetId && !path.includes(id));
      path.push(others.length && rand() < 0.15 ? pick(others) : freshStop());
    }
    if (won) path.push(game.targetId);
    paths.push(path);
  }
  const routes = paths.map((path, i): Route => {
    const steps: Step[] = path.slice(1).map((to, j) => ({
      from: path[j], to, name: names.get(to)!, fromName: names.get(path[j])!,
      fact: `Placeholder fact for the hop from ${names.get(path[j])} to ${names.get(to)}.`,
      color: pick(["green", "green", "yellow", "grey"]),
    }));
    return { pid: `stress-${game.id}-${i}`, game: game.id, won: path[path.length - 1] === game.targetId,
      jumps: steps.length, at: 1796380000000, example: true, steps };
  });
  cache.set(game.id, routes);
  return routes;
}

/** Stand-in for Claude's verdict: every hop holds, nothing is saved. */
export function fakeJudge(game: Game, from: string, typed: string) {
  const isTarget = tid(typed) === game.targetId;
  const name = isTarget ? game.target : typed;
  const to = tid(name);
  if (to === from) return { ok: false, reason: "That's where you already are. Name somewhere new." };
  return { ok: true, cached: true, to, name, fact: `Placeholder fact: ${typed} (no Claude on this preview).`,
    distance: isTarget ? 0 : 3, fromDistance: from === game.startId ? 4 : 3 };
}

/** Stand-in for Claude's own route: four made-up stops and the target. */
export function fakeClaudeRoute(game: Game) {
  const r = rng(game.n * 104729);
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const chain = [0, 1, 2, 3].map(() => ({ name: "Claude's " + pick(A) + " " + pick(B), fact: "Placeholder fact for Claude's route." }));
  return { chain: [...chain, { name: game.target, fact: "Placeholder fact: and here's the target." }] };
}

/** On while this branch is a preview; the real code paths below stay as they are on main. */
export const STRESS: boolean = true;
