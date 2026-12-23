# Bingo

Custom 5x5 bingo card generator: write your squares, share the link, mark the same card together live.

**Live:** [ledoudi.com/bingo/en](https://ledoudi.com/bingo/en/) (EN) · [French version](https://ledoudi.com/bingo/)

## Features
- 25 squares to fill in, shuffle, swap or lock
- One tap marks a square in green, a second in red, a third clears it
- Share link: everyone who opens it plays on the same card in real time
- FR / EN switch on every page, including shared cards
- No install, no account

## Project structure
| Path | Content |
|---|---|
| `src/page.html` | Page template: HTML, CSS and JavaScript, no text |
| `src/lang/en.js`, `src/lang/fr.js` | All texts and SEO tags, one file per language |
| `src/worker.js` | Server: pages, share image, shared cards (Durable Objects, WebSocket) |
| `wrangler.jsonc` | Cloudflare configuration |

A shared card is deleted 365 days after its last change.

## Run locally
Create a `.dev.vars` file:
```
CLE="any-key"
SEL="a-long-random-value"
```
then run `npx wrangler dev` and open http://localhost:8787/bingo/en/.

## Deployment
Every push to `main` is deployed by Cloudflare Workers Builds. Secrets to set on Cloudflare:

| Secret | Role |
|---|---|
| `CLE` | Key of the private card (`/bingo/#<key>`) |
| `SEL` | Signs the access cookie of the private card |
| `MDP_DEFAUT` | Default password of the private card, hashed (JSON `sel`, `h`, `v`) |
