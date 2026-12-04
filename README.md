# VaraGov

Self-hosted OpenGov governance UI for Vara Network — referenda list, live tallies
and threshold curves, conviction voting, a guided referendum-creation wizard, and
wallet-signed off-chain titles/descriptions/comments.

**Taking over this project? Read [HANDOFF.md](HANDOFF.md) first** — status,
verified/unverified surface, pitfalls, remaining work. Full specification:
[SPEC.md](SPEC.md). Screenshots: [docs/screenshots/](docs/screenshots/).

## Stack

Next.js (App Router, TS) · @polkadot/api · Tailwind 4 · Postgres + Prisma 7 ·
worker process indexing finalized blocks from the public Vara archive nodes.

## Development

```bash
npm install
cp .env.example .env              # DATABASE_URL for local Postgres
docker compose up -d postgres     # local Postgres on :5432
npx prisma migrate dev            # apply migrations + generate client
npm run dev                       # web on :3000
npm run worker                    # event listener (separate terminal)
npm run backfill                  # one-time: import 78 historical referenda
npm run check                     # self-checks: curve math + SIMA API (needs dev server)
npm test                          # fast unit tests (no DB or RPC required)
```

## Production (single VPS)

```bash
docker compose --profile prod up -d --build   # web + worker + postgres
```

Set a strong `VARAGOV_DB_PASSWORD`, then put Caddy/nginx with TLS in front of
:3000. Postgres is bound to localhost only; the production profile applies
migrations before starting the web and worker services.

## Architecture notes

- Live state (tallies, tracks, my votes) is read straight from chain RPC — the DB
  is never authoritative for ongoing referenda.
- Final tallies exist ONLY in the terminal events (`Confirmed/Rejected/…`); the
  worker captures them and snapshots the per-voter breakdown from the parent
  block's state. Missed blocks are re-processed on restart via the archive node
  (cursor in `WorkerCursor`).
- Off-chain content is SIMA-style: each title/description/comment is a standalone
  wallet-signed JSON message, verified server-side (proposer check for titles,
  existential-deposit + rate-limit gate for comments). No sessions or cookies.
- Known limitation: wallets without `signRaw` (Ledger) can vote but not comment.

## Internal treasury simulation

The `preview/treasury-simulator` branch runs a read-only VaraGov preview with
a mock grant with alternate referendum and payout outcomes, plus dashboard examples.
The **$1,000 grant · Medium Spender** option previews a 2,500,000 VARA request
against the illustrative track limits and timings in the stand review.

- On Railway, create one web service from this branch using its Dockerfile.
  Set `TREASURY_SIMULATION=1`, `TREASURY_SIMULATION_PASSWORD` (browser password
  for user `preview`), and `TREASURY_SIMULATION_BOT_TOKEN` (a separate random
  token). Railway passes `TREASURY_SIMULATION` to the Docker build argument of
  the same name. The flag must be set both at build and runtime.
- For a short test, leave `DATABASE_URL` and the Pre-Deploy Command unset.
  Run one instance and generate an HTTPS Railway domain targeting port 3000.
  Open `/treasury`. The current run and the latest 1,000 event frames are
  shared in memory and cleared when the web process restarts or redeploys.
- For persistent history, optionally add a dedicated Postgres service and
  set `DATABASE_URL=${{Postgres.DATABASE_URL}}` if the service is named
  `Postgres`. Set the Railway Pre-Deploy Command to
  `/nodejs/bin/node /app/node_modules/prisma/build/index.js migrate deploy`.
- **Preview screen** opens any case in the current browser. Cases are grouped
  into Referendum, Payout and Dashboard. The question mark shows the Russian
  explanations. Dashboard examples and selected edge cases are preview-only.
- **Start run**, **Next step** and **Restart run** update the shared run.
  When a case has several valid successors, **Next transition** chooses the
  branch. Restart starts a new run and preserves cursor progression. Wallet
  and live API routes are disabled on the preview deployment. The standard
  funding path starts the pool withdrawal during confirmation and restores
  the 100,000 VARA operating reserve after payout.

### Bot integration

The preview exposes `GET /api/simulation/events?after=<revision>` with
`Authorization: Bearer <TREASURY_SIMULATION_BOT_TOKEN>`. Start at cursor
`0` for a new preview. The response has `version: 1`, `frames` (up to 50,
oldest first), `nextCursor`, and `hasMore`. Each frame has a unique
`revision`, a `run` and `step`, the simulated block clock, the treasury and
referendum snapshot, and the events for that step. Block numbers repeat
between runs. Use `revision` to checkpoint and deduplicate. Treat cursors
as opaque signed 32-bit integers. In-memory revisions are time-based and can
have gaps. After a restart press **Start run** to generate fresh events.
Reset the bot's simulation cursor when switching storage modes or migrating
from the older millisecond-based cursor format. Poll only during test
sessions to preserve hosting credits.

The monitoring adapter consumes these normalized fixtures, not a Substrate
RPC response. It must map them to the Treasury alert rules, preserve the
cursor separately, link to the preview's `/treasury` and
`/referenda/<index>`, and send to a dedicated test Telegram topic. Use a
separate test instance in the production hosting environment with treasury
operations and the public feed disabled. The live monitor keeps its normal
RPC source and cursor. The feed can include additional transition kinds
even when the monitoring adapter has no formatter for them yet.

## Dev-node preview with on-chain test data

Run an isolated Vara development node with archive state. The browser,
web server, indexer and backfills must point at that same chain. Use a fresh
Postgres database for its index because referendum IDs and block numbers can
overlap with other chains.

- Build and run with `VARA_DEV_PREVIEW=1`. Set `TREASURY_SIMULATION=0`
  and keep `TREASURY_SIMULATION_PASSWORD` for the preview login (`preview`).
- The dev preview uses a labeled test rate of $0.0004 per VARA and defaults to
  $18,000 in infrastructure funding by September 30, 2027. Set
  `VARA_TREASURY_INFRASTRUCTURE` to override the test funding plan. The network
  still determines treasury balances, track parameters and referendum stages.
- At runtime set `VARA_RPC_URL` to the node WebSocket endpoint for the web
  server and worker. If the browser needs a different address for the same
  node, set `VARA_BROWSER_RPC_URL` on the web service. Any RPC override replaces
  the default endpoints, including for archive queries.
- For a local process, use `ws://127.0.0.1:9944`. For an HTTPS deployment
  with a locally hosted node, use a reachable `wss://` endpoint. Keep the node
  running while the test stand is in use.
- Apply `prisma migrate deploy` in the test database and run the worker with
  the same `DATABASE_URL` and `VARA_RPC_URL`. Start the worker before submitting
  transactions, or backfill the desired block interval afterwards.
