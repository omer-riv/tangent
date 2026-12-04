# Tangent

A daily curiosity game: plain HTML, CSS and JavaScript in `public/` (no build step), and a Cloudflare Worker in `worker/` that asks Claude and keeps the shared store in D1. The README covers setup, the API and the files.

## Terms

- **Puzzle**: a start and a target (`GAMES` in `public/shared.js`).
- **Stop**: a topic on the way. Its id is `tid(name)`, so the same stop reached by anyone is one node.
- **Jump** or **hop**: going from one stop to the next. Up to six per puzzle.
- **Route**: one player's finished jumps for a puzzle.

## Checks

```sh
npm test
npm run typecheck
```

`npm run dev` runs the real Worker locally; it needs `ANTHROPIC_API_KEY` in `.dev.vars` to judge new links.

## Rules

- Prompts stay in `worker/prompts.ts`. The page never sends a prompt or writes a verdict; it only says where it is and where it wants to go.
- Anything the page sends is cleaned in the Worker (`worker/store.ts`) before it's saved.
- `public/shared.js` is imported by both sides, so it stays plain JavaScript without DOM or Worker APIs.
