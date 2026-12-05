# Tangent

A daily curiosity game. Each puzzle gives you two things that seem to have nothing in common, like **Shark** and **William Shakespeare**, and you find your own way from one to the other in up to six jumps. You type any next stop; Claude judges whether the connection is real and writes the fact behind it. When you finish, the map opens to show everyone's routes, the shortest one anyone found, and Claude's own route (written ahead of time in a Claude session and posted to the Worker).

It started as a claude.ai artifact (in the find-countries repo, branch `ccr-988b4c0e-cpgzzn`, `tangent/`). Here it runs as its own site: a Cloudflare Worker that serves the page, asks Claude through the Anthropic API, and keeps the shared store in D1.

## How it plays

1. A puzzle opens on its start item, with a surprising fact about it.
2. You type a next stop: a person, place, thing or idea.
3. Claude checks the link. If it holds, you see the fact behind it and how many jumps the new stop is from the target, and the jump is marked 🟩 closer, 🟨 no closer or ⬛ further away. A rejected stop costs nothing, and going back to a stop you've visited is free.
4. Reaching the target shows one more fact about it. Reaching it, running out of jumps or giving up opens the crowd map.

## Running it

```sh
npm install
cp .dev.vars.example .dev.vars   # then put your Anthropic API key in it
npm run dev                      # http://localhost:8787, with a local D1
```

Without a key the page still loads and plays with links someone has already found; new links get "Claude isn't available right now".

```sh
npm test
npm run typecheck
```

## Deploying

`npm run deploy` (or Cloudflare's Workers Builds, connected to this repo) deploys the Worker. On first deploy wrangler creates the `tangent` D1 database; the Worker makes its tables, and puts the example players in, on first use (and refreshes them from `worker/seed/` after each deploy). Then:

- Set the API key: `npx wrangler secret put ANTHROPIC_API_KEY`, or in the dashboard under the Worker's Settings, Variables and Secrets.
- The game lives at https://tangent.smalldetour.app (`routes` in `wrangler.jsonc`); `wrangler deploy` creates the DNS record and certificate.
- `main` deploys to production. Every other branch gets a preview at `https://<preview-name>.tangent.smalldetour.app`, where the preview name is the branch name in lowercase with `/` turned into `-`. Previews share a scratch database, `tangent-preview`, which `wrangler preview` binds by the id in `wrangler.jsonc` (it doesn't create databases the way `wrangler deploy` does). Previews don't get production's secrets either: they share their own API key, set once with `npx wrangler preview base-config secret put ANTHROPIC_API_KEY`, which takes effect from each preview's next build.

## Files

| File | What it is |
| --- | --- |
| `public/index.html`, `style.css` | The page. |
| `public/game.js` | The game: the card, the moves and the 3D map (the `E` engine at the end). It reaches the server only through `api()`. |
| `public/shared.js` | The puzzles (`GAMES`) and topic ids, used by the page and the Worker. Add or change puzzles here. |
| `public/vendor/three.min.js` | three.js r128, served from the site rather than a CDN. |
| `worker/index.ts` | The Worker: the `/api/*` endpoints, the D1 tables and the calls to Claude. |
| `worker/prompts.ts` | What Claude is asked: judging a hop and a stop's distance to the target. |
| `worker/store.ts` | The store's rules: what a saved route, or a posted Claude route, may hold and how a player's routes are kept (tested in `tests/`). |
| `worker/seed/` | Three example players, marked as examples: at least three routes per puzzle between them (five for puzzles 6–8). The Worker reloads them each time it starts. |

## The API

| Endpoint | Does |
| --- | --- |
| `POST /api/judge` `{ game, from, fromName, typed }` | Judges a hop. Accepted hops are saved, keyed by where they leave from and what was typed, and reused in every puzzle; rejections aren't saved. The answer carries both stops' distances to this puzzle's target. |
| `GET /api/distance?game&id` | A stop's saved distance, if any. |
| `GET /api/route?game` | Claude's own route, or an empty `chain` until one is posted. |
| `POST /api/route` `{ game, chain }` | Stores Claude's own route for a puzzle, replacing any earlier one. Needs `Authorization: Bearer <ROUTE_TOKEN>`; see below. |
| `GET /api/routes?game` | Everyone's finished routes for a puzzle (up to 500 players). |
| `POST /api/routes` `{ uid, route }` | Saves a finished route under the player's anonymous id (kept in the browser), up to 20 per puzzle. |

The prompts live in the Worker, not the page, so the API can only be used to play, and players can't write verdicts into the store. Calls that would ask Claude are limited to 20 a minute per visitor (`CLAUDE_LIMIT`); saved links don't count.

Judging uses Claude Opus 5.5 (low effort), with the API's server-side fallback on if a safety check declines one. A stop's distance, when the judge didn't give one, is a quick guess from Claude Haiku 5.5. Each distance is saved the first time, so everyone sees the same number.

## Claude's route

The Worker doesn't ask Claude for its own route. You write it in a Claude session (claude.ai or Claude Code) and post it:

```sh
curl -X POST https://tangent.smalldetour.app/api/route \
  -H "Authorization: Bearer $ROUTE_TOKEN" -H "content-type: application/json" \
  -d '{ "game": "d3", "chain": [
        { "name": "Jaws", "fact": "…how Jaws connects to Shark…" },
        { "name": "…", "fact": "…" },
        { "name": "William Shakespeare", "fact": "…how it connects to the stop before…" } ] }'
```

- `game` is the puzzle's id from `GAMES` in `public/shared.js` (`d1` to `d8`).
- `chain` is the stops after the start, in order: 1 to 6 of them (3 to 5 reads best), none repeated, the last one the puzzle's target. Each has a `name` (a topic's usual name, up to 60 characters) and a `fact` (one sentence, up to 300 characters, on how it connects to the stop before; the first one's connects to the start). A leading copy of the start is dropped.
- The answer is the route as it was saved. Posting again replaces it. A bad chain gets `400` with what's wrong in `detail`.

A prompt that works in the session: *"Tangent is a trivia game where each hop needs a direct, true, specific connection to the previous stop. Give one short, solid chain of 3 to 5 hops from <start> to <target>: surprising but accurate links. For each, a name and one sentence, at most 35 words, on how it connects to the previous stop. The last item is <target>. Reply as JSON: `[{ "name", "fact" }]`."*

`ROUTE_TOKEN` is a secret, any long random string: `npx wrangler secret put ROUTE_TOKEN` (and `npx wrangler preview base-config secret put ROUTE_TOKEN` for previews), or `ROUTE_TOKEN=…` in `.dev.vars` locally. Without it, posting is refused.

## D1 tables

| Table | Holds |
| --- | --- |
| `links` | Accepted hops: the stop's name, the fact and the distances. |
| `topics` | A stop's distance to a puzzle's target. |
| `refs` | Claude's own route for each puzzle, as posted. |
| `players` | `{ games: { <puzzle>: [route, …] } }` for each player id. |

A wrong verdict stays until it's deleted from `links` (or `refs`), for example with `npx wrangler d1 execute tangent --remote --command "DELETE FROM links WHERE key = '…'"`.

## Notes

- The puzzle facts, arrival facts and example routes were written by hand from memory and haven't been checked against sources.
- Players have no accounts: the id in the browser is the only thing that ties a player to their routes.
