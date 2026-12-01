# Liked Tweets

A fast, searchable archive of your liked tweets on X. Keyword and semantic
search, `#tag` / `@author` filters, saved searches, and a feed that picks up
new likes as you make them.

Built with TanStack Start, React 19, Tailwind + shadcn/ui, Postgres
(pgvector) and [react-tweet](https://react-tweet.vercel.app).

## How it works

- **Storage** — tweet ids plus hydrated text/author/media live in one
  Postgres table (`src/data/schema.sql`).
- **Sync** — the server polls your X Likes timeline with your own session
  cookies (`src/lib/tweets.server.ts`, `src/lib/x-session.ts`) and stores
  new likes.
- **Hydration** — tweets imported by id only are filled from X's public
  syndication API (`bun run db:hydrate`).
- **Search** — Postgres full-text search, fused with vector search when an
  embedding provider is configured (`src/lib/embeddings.ts`). A GitHub
  Action embeds new tweets daily within Cloudflare Workers AI's free quota.

## Setup

Requires [Bun](https://bun.sh) and a Postgres database with the `vector`
extension (a free [Neon](https://neon.tech) project works).

```bash
bun install
cp .env.example .env.local   # fill in DATABASE_URL at least
bun run db:migrate           # create / update the schema
bun run dev                  # http://localhost:3000
```

### Import likes

- **From a list of ids** — put a JSON array of tweet ids (newest first) in
  `src/db/tweet-ids.json`, then `bun run db:seed` and `bun run db:hydrate`.
- **Live sync** — fill the `X_*` session variables (see
  [scripts/README.md](scripts/README.md)); the app then pulls new likes
  every minute while open.

### Semantic search (optional)

Set `EMBEDDINGS_PROVIDER` and its key, then `bun run db:embed`. For the
scheduled run, add `DATABASE_URL`, `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_API_TOKEN` as repository secrets
(`.github/workflows/embed.yml`).

## Search syntax

| Query        | Matches                   |
| ------------ | ------------------------- |
| `rust async` | text, ranked by relevance |
| `#design`    | tweets with that hashtag  |
| `@author`    | tweets by that account    |

Filters (`sort`, `media`, `since`) live in the URL, so any view is linkable.

## Scripts

| Command               | What it does                                   |
| --------------------- | ---------------------------------------------- |
| `bun run dev`         | dev server                                     |
| `bun run check`       | format check, lint, typecheck                  |
| `bun run test`        | unit tests                                     |
| `bun run db:*`        | migrate, seed, backfill, hydrate, embed        |
| `bun run xenv:rotate` | refresh X session vars from a DevTools snippet |

## Privacy

Your X session cookies grant full access to your account. Keep them in
`.env.local` / your host's secret store only; `.env*` files are gitignored.
Syncing uses X's private web API and may break or violate X's terms; use at
your own risk.

## License

[MIT](LICENSE)
