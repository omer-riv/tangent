import { describe, expect, it } from "vitest";
import { GAMES, gameById, slug, tid } from "../public/shared.js";
import { PLAYS_KEPT, addPlay, clampDist, cleanChain, cleanRoute, linkKey, routesFor, type Route } from "../worker/store";
import example1 from "../worker/seed/example-1.json";
import example2 from "../worker/seed/example-2.json";
import example3 from "../worker/seed/example-3.json";

const step = (from: string, to: string, extra = {}) => ({ from, to, name: to.slice(2), fromName: from.slice(2), fact: "A fact.", color: "green", ...extra });
const route = (pid: string, extra = {}) => ({ pid, game: "d1", won: true, at: 1, steps: [step("t-cleopatra", "t-ketchup")], ...extra });

describe("topic ids", () => {
  it("are the same for the same stop however it's written", () => {
    expect(tid("The Moon")).toBe(tid("moon"));
    expect(tid("Pokémon")).toBe("t-pokemon");
    expect(slug("Romeo & Juliet")).toBe("romeo-and-juliet");
  });
  it("give every puzzle a start and a target", () => {
    for (const g of GAMES) expect([g.startId, g.targetId]).toEqual([tid(g.start), tid(g.target)]);
  });
  it("key a link by where it leaves from and what was typed", () => {
    expect(linkKey("t-shark", "  West Side Story")).toBe("x__t-shark__west-side-story");
  });
});

describe("clampDist", () => {
  it("keeps a distance within 0 to 6", () => {
    expect([clampDist(-2), clampDist(3.4), clampDist("9"), clampDist("far")]).toEqual([0, 3, 6, null]);
  });
});

describe("cleanRoute", () => {
  it("keeps a good route", () => {
    expect(cleanRoute(route("a1"))).toMatchObject({ pid: "a1", game: "d1", won: true, jumps: 1 });
  });
  it("refuses an unknown puzzle, a bad stop id or no steps", () => {
    expect(cleanRoute(route("a1", { game: "zz" }))).toBeNull();
    expect(cleanRoute(route("a1", { steps: [step("t-cleopatra", "<script>")] }))).toBeNull();
    expect(cleanRoute(route("a1", { steps: [] }))).toBeNull();
  });
  it("reads the prototype's \"start\" as the puzzle's start", () => {
    const r = cleanRoute(route("a1", { steps: [step("start", "t-egypt", { fromName: "Today's fact" })] }))!;
    expect(r.steps[0]).toMatchObject({ from: "t-cleopatra", fromName: "Cleopatra" });
  });
  it("caps what a step can hold", () => {
    const r = cleanRoute(route("a1", { won: "yes", steps: [step("t-cleopatra", "t-ketchup", { fact: "x".repeat(900), color: "purple" })] }))!;
    expect(r.won).toBe(false);
    expect(r.steps[0].fact).toHaveLength(400);
    expect(r.steps[0].color).toBe("grey");
  });
});

describe("cleanChain", () => {
  const d3 = gameById("d3")!;
  const stop = (name: string, fact = "A fact.") => ({ name, fact });
  it("keeps a good route and gives its last stop the target's name", () => {
    expect(cleanChain([stop("Jaws"), stop("the  William   Shakespeare")], d3))
      .toEqual([stop("Jaws"), stop("William Shakespeare")]);
  });
  it("drops a leading copy of the start", () => {
    expect(cleanChain([stop("Shark"), stop("William Shakespeare")], d3)).toEqual([stop("William Shakespeare")]);
  });
  it("refuses a route that misses the target, repeats a stop, runs long or leaves a fact out", () => {
    expect(cleanChain([stop("Jaws")], d3)).toBeNull();
    expect(cleanChain([stop("Jaws"), stop("jaws"), stop("William Shakespeare")], d3)).toBeNull();
    expect(cleanChain([stop("Jaws"), stop("Shark"), stop("William Shakespeare")], d3)).toBeNull();
    expect(cleanChain(["a", "b", "c", "d", "e", "f"].map(n => stop(n)).concat([stop("William Shakespeare")]), d3)).toBeNull();
    expect(cleanChain([stop("Jaws", ""), stop("William Shakespeare")], d3)).toBeNull();
    expect(cleanChain("Jaws", d3)).toBeNull();
    expect(cleanChain([], d3)).toBeNull();
  });
  it("caps what a stop can hold", () => {
    const c = cleanChain([stop("Jaws", "x".repeat(900)), stop("William Shakespeare")], d3)!;
    expect(c[0].fact).toHaveLength(300);
  });
});

describe("addPlay", () => {
  it("replaces an earlier save of the same play and keeps the latest plays", () => {
    let p = addPlay(null, cleanRoute(route("a"))!);
    p = addPlay(p, cleanRoute(route("a", { won: false }))!);
    expect(p.games.d1).toHaveLength(1);
    expect(p.games.d1[0].won).toBe(false);
    for (let i = 0; i < PLAYS_KEPT + 5; i++) p = addPlay(p, cleanRoute(route("p" + i))!);
    expect(p.games.d1).toHaveLength(PLAYS_KEPT);
    expect(p.games.d1.at(-1)!.pid).toBe(`p${PLAYS_KEPT + 4}`);
  });
});

describe("the example players", () => {
  const players = [example1, example2, example3].map((x, i) => ({ uid: `example-${i + 1}`, player: x as unknown as { games: Record<string, Route[]>; at: number; example: boolean } }));
  it("have at least three routes for every puzzle, each marked as an example", () => {
    for (const g of GAMES) {
      const routes = routesFor(players, g.id);
      expect(routes.length).toBeGreaterThanOrEqual(3);
      expect(routes.every(r => r.example)).toBe(true);
    }
  });
  it("start every route at the puzzle's start, and winning ones end on its target", () => {
    for (const g of GAMES) for (const r of routesFor(players, g.id)) {
      expect(r.steps[0].from).toBe(g.startId);
      r.steps.slice(1).forEach((s, i) => expect(s.from).toBe(r.steps[i].to));
      if (r.won) expect(r.steps.at(-1)!.to).toBe(g.targetId);
    }
  });
});
