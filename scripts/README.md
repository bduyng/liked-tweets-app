# Scripts

## Rotate X session env vars from a pasted fetch snippet

This updates local `.env` (gitignored) and Vercel Production env vars used by `src/lib/x-session.ts`.

### Usage (recommended)

Copy the `fetch("https://x.com/i/api/graphql/.../Likes", { headers: { ... } })` snippet from DevTools, then either:

**Option A — paste into a file** (e.g. `scripts/fetch.ts`), then:

```bash
pnpm exec tsx scripts/rotate-x-env.ts --both --input scripts/fetch.ts
```

**Option B — pipe from clipboard:**

```bash
pbpaste | pnpm xenv:rotate
```

`scripts/fetch.ts` is gitignored because it contains session cookies.

### Update only local `.env`

```bash
pbpaste | tsx scripts/rotate-x-env.ts --local
```

### Update only Vercel (production)

```bash
pbpaste | tsx scripts/rotate-x-env.ts --prod --target production
```

### Notes

- The script trims all values to avoid newline-related “invalid header value” errors in production.
- After updating Vercel env vars, create a new deployment for runtime to pick them up.
